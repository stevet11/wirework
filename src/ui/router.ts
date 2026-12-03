// Orthogonal wire router. Each wire is found with A* on the board's 10-unit
// grid: part bodies are obstacles, turns cost extra (so routes stay simple),
// and running alongside a different net's wire costs a lot (so wires don't
// stack on top of each other). Wires from the same output may share a path.
import { pinKey, type Comp, type Wire } from '../sim/circuit';
import { BOARD_MAX, boardOf, CELL, pinsOf, size, type Pin } from './geometry';

export interface Pt { x: number; y: number }

const COLS = BOARD_MAX.w / CELL + 1;
const ROWS = BOARD_MAX.h / CELL + 1;
const STEP = 1;
const BEND = 6;
const PARALLEL = 12; // sharing a track with another net
const CROSS = 1.5; // crossing another net
const HUG = 3; // running right alongside a part
const WALL = 1, NEAR = 2;
const DX = [1, 0, -1, 0];
const DY = [0, 1, 0, -1];

const cellOf = (v: number) => Math.round(v / CELL);
const dirOf = (dx: number, dy: number) => (dx > 0 ? 0 : dy > 0 ? 1 : dx < 0 ? 2 : 3);

/** Routes every wire. Returns a polyline per wire, keyed by its input pin. */
export function routeWires(comps: Comp[], wires: Wire[]): Map<string, Pt[]> {
  const blocked = obstacles(comps);

  const pinMap = new Map<string, Pin>();
  for (const c of comps) for (const p of pinsOf(c)) pinMap.set(`${p.io}:${c.id}:${p.p}`, p);

  // Net occupancy per axis: -1 free, otherwise the net id that holds it.
  const hNet = new Int32Array(COLS * ROWS).fill(-1);
  const vNet = new Int32Array(COLS * ROWS).fill(-1);

  const jobs = wires
    .map((w) => ({ w, a: pinMap.get(`out:${w.from.c}:${w.from.p}`), b: pinMap.get(`in:${w.to.c}:${w.to.p}`) }))
    .filter((j): j is { w: Wire; a: Pin; b: Pin } => !!j.a && !!j.b)
    // Short hops first so they get the direct tracks.
    .sort((p, q) => Math.abs(p.a.x - p.b.x) + Math.abs(p.a.y - p.b.y) - Math.abs(q.a.x - q.b.x) - Math.abs(q.a.y - q.b.y));

  const out = new Map<string, Pt[]>();
  for (const { w, a, b } of jobs) {
    const net = w.from.c * 16 + w.from.p;
    const pts = route(a, b, net, blocked, hNet, vNet) ?? fallback(a, b);
    claim(pts, net, hNet, vNet);
    out.set(pinKey(w.to), pts);
  }
  return out;
}

/** Route from an output pin to a point (used for the live preview while dragging). */
export function routePreview(comps: Comp[], from: Pin, to: Pin): Pt[] {
  const blocked = obstacles(comps);
  const empty = new Int32Array(COLS * ROWS).fill(-1);
  const [a, b] = from.io === 'out' ? [from, to] : [to, from];
  return route(a, b, -2, blocked, empty, empty) ?? fallback(a, b);
}

/**
 * WALL for cells covered by a part (body plus half a cell; pins sit on that rim),
 * NEAR for the ring of cells just outside, which routes may use but prefer not to.
 */
function obstacles(comps: Comp[]): Uint8Array {
  const grid = new Uint8Array(COLS * ROWS);
  // Wires stay on the board: everything past its edge is a wall.
  const board = boardOf(comps);
  const cols = board.w / CELL, rows = board.h / CELL;
  for (let gy = 0; gy < ROWS; gy++) {
    for (let gx = 0; gx < COLS; gx++) if (gx > cols || gy > rows) grid[gy * COLS + gx] = WALL;
  }
  const mark = (c: Comp, pad: number, v: number) => {
    const { w, h } = size(c);
    const x0 = Math.ceil((c.x - w / 2 - pad) / CELL), x1 = Math.floor((c.x + w / 2 + pad) / CELL);
    const y0 = Math.ceil((c.y - h / 2 - pad) / CELL), y1 = Math.floor((c.y + h / 2 + pad) / CELL);
    for (let gy = Math.max(0, y0); gy <= Math.min(ROWS - 1, y1); gy++) {
      for (let gx = Math.max(0, x0); gx <= Math.min(COLS - 1, x1); gx++) {
        const i = gy * COLS + gx;
        if (grid[i] !== WALL) grid[i] = v;
      }
    }
  };
  for (const c of comps) mark(c, CELL * 1.5, NEAR);
  for (const c of comps) mark(c, CELL / 2, WALL);
  return grid;
}

function route(
  a: Pin, b: Pin, net: number,
  blocked: Uint8Array, hNet: Int32Array, vNet: Int32Array,
): Pt[] | null {
  // Leave each pin by one cell in the direction it faces.
  const sx = cellOf(a.x) + a.dx, sy = cellOf(a.y) + a.dy;
  const ex = cellOf(b.x) + b.dx, ey = cellOf(b.y) + b.dy;
  if (!inBounds(sx, sy) || !inBounds(ex, ey)) return null;
  const startDir = dirOf(a.dx, a.dy);
  const arriveDir = dirOf(-b.dx, -b.dy); // heading into the input pin
  const start = sy * COLS + sx, goal = ey * COLS + ex;

  const GOAL = N;
  cost.fill(Infinity);
  prev.fill(-1);
  closed.fill(0);
  heap.clear();
  // Distance left, plus one turn if not yet lined up with the goal.
  const h = (cell: number) => {
    const ddx = Math.abs((cell % COLS) - ex), ddy = Math.abs(Math.floor(cell / COLS) - ey);
    return ddx + ddy + (ddx && ddy ? BEND : 0);
  };
  // Among equal estimates, expand the one furthest along first.
  const prio = (g: number, cell: number) => g + h(cell) - g * 1e-3;

  const s0 = start * 4 + startDir;
  cost[s0] = 0;
  heap.push(s0, prio(0, start));

  while (heap.size) {
    const [state] = heap.pop();
    if (state === GOAL) break;
    if (closed[state]) continue; // already expanded via a cheaper entry
    closed[state] = 1;
    const g = cost[state];
    const cell = Math.floor(state / 4), dir = state % 4;

    if (cell === goal) {
      const turns = dir === arriveDir ? 0 : (dir + 2) % 4 === arriveDir ? 2 : 1;
      const total = g + turns * BEND;
      if (total < cost[GOAL]) { cost[GOAL] = total; prev[GOAL] = state; heap.push(GOAL, total); }
      continue;
    }

    const cx = cell % COLS, cy = Math.floor(cell / COLS);
    for (let nd = 0; nd < 4; nd++) {
      if (nd === (dir + 2) % 4) continue; // no U-turns
      const nx = cx + DX[nd], ny = cy + DY[nd];
      if (!inBounds(nx, ny)) continue;
      const ncell = ny * COLS + nx;
      if (blocked[ncell] === WALL && ncell !== goal) continue;
      let step = STEP + (nd === dir ? 0 : BEND) + (blocked[ncell] === NEAR ? HUG : 0);
      const horiz = nd % 2 === 0;
      const same = horiz ? hNet[ncell] : vNet[ncell];
      const other = horiz ? vNet[ncell] : hNet[ncell];
      if (same !== -1 && same !== net) step += PARALLEL;
      if (other !== -1 && other !== net) step += CROSS;
      const ns = ncell * 4 + nd;
      const ng = g + step;
      if (ng < cost[ns]) {
        cost[ns] = ng;
        prev[ns] = state;
        heap.push(ns, prio(ng, ncell));
      }
    }
  }

  if (prev[GOAL] === -1) return null;
  const cells: Pt[] = [];
  for (let s = prev[GOAL]; s !== -1; s = prev[s]) {
    const c = Math.floor(s / 4);
    cells.push({ x: (c % COLS) * CELL, y: Math.floor(c / COLS) * CELL });
  }
  cells.reverse();
  return simplify([{ x: a.x, y: a.y }, ...cells, { x: b.x, y: b.y }]);
}

/** A plain three-segment route for when no clear path exists. */
function fallback(a: Pin, b: Pin): Pt[] {
  const mx = Math.round((a.x + b.x) / 2 / CELL) * CELL;
  return simplify([{ x: a.x, y: a.y }, { x: mx, y: a.y }, { x: mx, y: b.y }, { x: b.x, y: b.y }]);
}

function claim(pts: Pt[], net: number, hNet: Int32Array, vNet: Int32Array) {
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i - 1], q = pts[i];
    const horiz = p.y === q.y;
    const n = Math.round(Math.abs(horiz ? q.x - p.x : q.y - p.y) / CELL);
    const sdx = Math.sign(q.x - p.x), sdy = Math.sign(q.y - p.y);
    for (let k = 0; k <= n; k++) {
      const gx = cellOf(p.x) + sdx * k, gy = cellOf(p.y) + sdy * k;
      if (!inBounds(gx, gy)) continue;
      (horiz ? hNet : vNet)[gy * COLS + gx] = net;
    }
  }
}

/** Drops points that sit in the middle of a straight run. */
function simplify(pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (last && last.x === p.x && last.y === p.y) continue;
    const prev = out[out.length - 2];
    if (prev && last && ((prev.x === last.x && last.x === p.x) || (prev.y === last.y && last.y === p.y))) {
      out[out.length - 1] = p;
    } else {
      out.push(p);
    }
  }
  return out;
}

// Search buffers, reused across routes (the router is synchronous).
const N = COLS * ROWS * 4;
const cost = new Float32Array(N + 1);
const prev = new Int32Array(N + 1);
const closed = new Uint8Array(N + 1);

const inBounds = (x: number, y: number) => x >= 0 && y >= 0 && x < COLS && y < ROWS;

/** Minimal binary min-heap of (state, priority). */
class Heap {
  private items: number[] = [];
  private prio: number[] = [];
  get size() { return this.items.length; }
  clear() { this.items.length = 0; this.prio.length = 0; }
  push(item: number, p: number) {
    const it = this.items, pr = this.prio;
    let i = it.length;
    it.push(item); pr.push(p);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (pr[parent] <= p) break;
      it[i] = it[parent]; pr[i] = pr[parent];
      i = parent;
    }
    it[i] = item; pr[i] = p;
  }
  pop(): [number, number] {
    const it = this.items, pr = this.prio;
    const top: [number, number] = [it[0], pr[0]];
    const item = it.pop()!, p = pr.pop()!;
    if (it.length) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i, mp = p;
        if (l < it.length && pr[l] < mp) { m = l; mp = pr[l]; }
        if (r < it.length && pr[r] < mp) { m = r; mp = pr[r]; }
        if (m === i) break;
        it[i] = it[m]; pr[i] = pr[m];
        i = m;
      }
      it[i] = item; pr[i] = p;
    }
    return top;
  }
}

const heap = new Heap();

/** Grid points every CELL along an orthogonal polyline, start to end. */
function samples(pts: Pt[]): string[] {
  const out = [`${pts[0].x},${pts[0].y}`];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const n = Math.round((Math.abs(b.x - a.x) + Math.abs(b.y - a.y)) / CELL);
    for (let k = 1; k <= n; k++) {
      out.push(`${Math.round(a.x + ((b.x - a.x) * k) / n)},${Math.round(a.y + ((b.y - a.y) * k) / n)}`);
    }
  }
  return out;
}

/**
 * Where wires fed by the same output split apart: the last point each wire
 * shares with an earlier wire of its net. Returned with the feeding pin so the
 * caller can colour the dot by signal.
 */
export function junctions(wires: Wire[], routes: Map<string, Pt[]>): { x: number; y: number; from: Wire['from'] }[] {
  const seen = new Map<string, string[][]>();
  const found = new Map<string, { x: number; y: number; from: Wire['from'] }>();
  for (const w of wires) {
    const pts = routes.get(pinKey(w.to));
    if (!pts) continue;
    const net = pinKey(w.from);
    const mine = samples(pts);
    const earlier = seen.get(net) ?? [];
    let best = 0;
    for (const other of earlier) {
      let k = 0;
      while (k < mine.length && k < other.length && mine[k] === other[k]) k++;
      best = Math.max(best, k);
    }
    if (best > 1 && best < mine.length) {
      const key = mine[best - 1];
      const [x, y] = key.split(',').map(Number);
      found.set(`${net}@${key}`, { x, y, from: w.from });
    }
    earlier.push(mine);
    seen.set(net, earlier);
  }
  return [...found.values()];
}
