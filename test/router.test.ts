import { describe, expect, it } from 'vitest';
import { addPart, connect, newCircuit, pinKey, portId, type Circuit, type Comp } from '../src/sim/circuit';
import { pinsOf, size } from '../src/ui/geometry';
import { junctions, routeWires, type Pt } from '../src/ui/router';

/** True if any segment passes through a part's body (touching its edge at a pin is fine). */
function cutsThrough(pts: Pt[], comps: Comp[]): Comp | null {
  for (const c of comps) {
    const { w, h } = size(c.kind);
    const x0 = c.x - w / 2 + 1, x1 = c.x + w / 2 - 1, y0 = c.y - h / 2 + 1, y1 = c.y + h / 2 - 1;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      const steps = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      for (let k = 0; k <= steps; k++) {
        const t = steps ? k / steps : 0;
        const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t;
        if (x > x0 && x < x1 && y > y0 && y < y1) return c;
      }
    }
  }
  return null;
}

/** The Switchback solution, deliberately laid out so naive curves cross parts. */
function busyBoard(): Circuit {
  const c = newCircuit();
  const l1 = addPart(c, 'latch', 250, 200), a1 = addPart(c, 'and', 380, 130);
  const l2 = addPart(c, 'latch', 500, 150), a2 = addPart(c, 'and', 460, 340);
  const w = (f: number, fp: number, t: number, tp = 0) => connect(c, { c: f, p: fp }, { c: t, p: tp });
  w(portId(c, 'bumpE'), 0, l1.id, 0);
  w(l1.id, 1, portId(c, 'thrE'));
  w(l1.id, 0, a1.id, 0);
  w(portId(c, 'bumpN'), 0, a1.id, 1);
  w(a1.id, 0, l2.id, 0);
  w(l1.id, 0, a2.id, 0);
  w(l2.id, 1, a2.id, 1);
  w(a2.id, 0, portId(c, 'thrN'));
  w(l2.id, 0, portId(c, 'thrW'));
  return c;
}

describe('wire router', () => {
  it('routes every wire orthogonally, end to end, without crossing a part', () => {
    const c = busyBoard();
    const routes = routeWires(c.comps, c.wires);
    expect(routes.size).toBe(c.wires.length);
    for (const w of c.wires) {
      const pts = routes.get(pinKey(w.to))!;
      const from = pinsOf(c.comps.find((x) => x.id === w.from.c)!).find((p) => p.io === 'out' && p.p === w.from.p)!;
      const to = pinsOf(c.comps.find((x) => x.id === w.to.c)!).find((p) => p.io === 'in' && p.p === w.to.p)!;
      expect(pts[0]).toEqual({ x: from.x, y: from.y });
      expect(pts[pts.length - 1]).toEqual({ x: to.x, y: to.y });
      for (let i = 1; i < pts.length; i++) {
        expect(pts[i].x === pts[i - 1].x || pts[i].y === pts[i - 1].y).toBe(true);
      }
      expect(cutsThrough(pts, c.comps)?.kind ?? null).toBeNull();
    }
  });

  it('keeps simple connections simple', () => {
    const c = newCircuit();
    const p = addPart(c, 'battery', 380, 270);
    connect(c, { c: p.id, p: 0 }, { c: portId(c, 'thrE'), p: 0 });
    const pts = [...routeWires(c.comps, c.wires).values()][0];
    expect(pts).toHaveLength(2); // one straight run
  });

  it('every pin sits on the 10-unit grid', () => {
    const c = busyBoard();
    addPart(c, 'not', 300, 400);
    addPart(c, 'clock', 200, 400);
    for (const comp of c.comps) {
      for (const pin of pinsOf(comp)) {
        expect(pin.x % 10).toBe(0);
        expect(pin.y % 10).toBe(0);
      }
    }
  });
});

describe('junctions', () => {
  it('marks the split when one output feeds two inputs', () => {
    const c = busyBoard();
    const routes = routeWires(c.comps, c.wires);
    // latch 1's Q feeds two ANDs; latch 1 is the first part added after the ports
    const l1 = c.comps.find((x) => x.kind === 'latch')!;
    const js = junctions(c.wires, routes).filter((j) => j.from.c === l1.id && j.from.p === 0);
    expect(js).toHaveLength(1);
  });

  it('has none when every output feeds one input', () => {
    const c = newCircuit();
    const p = addPart(c, 'battery', 380, 270);
    connect(c, { c: p.id, p: 0 }, { c: portId(c, 'thrE'), p: 0 });
    expect(junctions(c.wires, routeWires(c.comps, c.wires))).toHaveLength(0);
  });
});
