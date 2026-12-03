// Board layout: part sizes and pin positions. Everything lands on a 10-unit
// grid (parts snap to it, half-sizes and pin spacing are multiples of it) so
// the wire router can work on whole cells.
import { EDIT_PIN_X, EDIT_PIN_Y } from '../sim/chips';
import { BOARD_MAX, BOARD_MIN, defOf, isEdgePin, isPort, PORT_LAYOUT, type Comp, type Dir, type Kind } from '../sim/circuit';

export { BOARD_MAX, BOARD_MIN };
export const CELL = 10;
const PIN_SPACING = 20;

/** Gap between a part's far edge and the board edge: the shell margin plus room for the ports. */
const MARGIN = { x: 140, y: 80 };

const up20 = (v: number) => Math.ceil(v / 20) * 20;

/** The board is as big as the parts on it need (never smaller than BOARD_MIN). */
export function boardOf(comps: readonly Comp[]): { w: number; h: number } {
  let right = 0, bottom = 0;
  for (const c of comps) {
    if (isPort(c.kind) || isEdgePin(c.kind)) continue;
    const { w, h } = size(c);
    right = Math.max(right, c.x + w / 2);
    bottom = Math.max(bottom, c.y + h / 2);
  }
  return {
    w: Math.min(BOARD_MAX.w, Math.max(BOARD_MIN.w, up20(right + MARGIN.x))),
    h: Math.min(BOARD_MAX.h, Math.max(BOARD_MIN.h, up20(bottom + MARGIN.y))),
  };
}

/** Moves the robot's east and south ports (and a chip's OUT pins) to the board's edges. Returns the board size. */
export function layoutBoard(comps: Comp[]): { w: number; h: number } {
  const board = boardOf(comps);
  for (const c of comps) {
    if (isPort(c.kind)) {
      const side = PORT_LAYOUT[c.kind].side;
      if (side === 'E') c.x = board.w - 60;
      else if (side === 'S') c.y = board.h - 32;
    } else if (c.kind === 'pinOut') {
      c.x = board.w - 60;
    }
  }
  return board;
}

/** The dashed "robot shell" that movable parts live inside. */
export const shellOf = (board: { w: number; h: number }) => ({ x0: 120, y0: 60, x1: board.w - 120, y1: board.h - 60 });

export type IO = 'in' | 'out';
export interface Pin { comp: Comp; io: IO; p: number; x: number; y: number; dx: number; dy: number }

/** Direction a port's pin points: inward from the edge it hugs. */
export const NORMAL: Record<Dir, [number, number]> = { N: [0, 1], S: [0, -1], W: [1, 0], E: [-1, 0] };

/** Anything with a kind (and, for chips, a chip id) can be measured. */
export type Shape = { kind: Kind; chip?: string };

export function size(c: Shape): { w: number; h: number } {
  const kind = c.kind;
  if (isPort(kind)) return { w: 100, h: 36 };
  if (isEdgePin(kind)) return { w: 100, h: 26 };
  if (kind === 'chip') {
    const d = defOf(c);
    const n = Math.max(d.inputs.length, d.outputs.length, 1);
    return { w: 100, h: n * PIN_SPACING + 20 };
  }
  switch (kind) {
    case 'latch': return { w: 80, h: 64 };
    case 'not': return { w: 60, h: 40 };
    case 'battery': case 'clock': case 'switch': case 'delay': return { w: 80, h: 40 };
    default: return { w: 80, h: 52 };
  }
}


export function pinsOf(comp: Comp): Pin[] {
  const def = defOf(comp);
  const { w, h } = size(comp);
  if (isPort(comp.kind)) {
    const [nx, ny] = NORMAL[PORT_LAYOUT[comp.kind].side];
    const ext = nx !== 0 ? w / 2 : h / 2;
    const io: IO = def.inputs.length ? 'in' : 'out';
    return [{ comp, io, p: 0, x: comp.x + nx * ext, y: comp.y + ny * ext, dx: nx, dy: ny }];
  }
  const spread = (n: number, i: number) => (i - (n - 1) / 2) * PIN_SPACING;
  const pins: Pin[] = [];
  def.inputs.forEach((_, i) =>
    pins.push({ comp, io: 'in', p: i, x: comp.x - w / 2, y: comp.y + spread(def.inputs.length, i), dx: -1, dy: 0 }));
  def.outputs.forEach((_, i) =>
    pins.push({ comp, io: 'out', p: i, x: comp.x + w / 2, y: comp.y + spread(def.outputs.length, i), dx: 1, dy: 0 }));
  return pins;
}

/** Snaps a part's centre to the grid and keeps it inside the largest board. */
export function clampPos(c: Shape, x: number, y: number): [number, number] {
  // A chip's own pins slide along the edge of the board.
  if (isEdgePin(c.kind)) {
    const sy = Math.round(y / CELL) * CELL;
    return [EDIT_PIN_X[c.kind], Math.max(EDIT_PIN_Y.min, Math.min(EDIT_PIN_Y.max, sy))]; // layoutBoard fixes OUT's x
  }
  const { w, h } = size(c);
  const up = (v: number) => Math.ceil(v / CELL) * CELL;
  const down = (v: number) => Math.floor(v / CELL) * CELL;
  const sx = Math.round(x / CELL) * CELL, sy = Math.round(y / CELL) * CELL;
  return [
    Math.max(up(120 + 20 + w / 2), Math.min(down(BOARD_MAX.w - MARGIN.x - w / 2), sx)),
    Math.max(up(60 + 20 + h / 2), Math.min(down(BOARD_MAX.h - MARGIN.y - h / 2), sy)),
  ];
}
