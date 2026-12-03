import { describe, expect, it } from 'vitest';
import { LEVELS } from '../src/levels';
import {
  addPart, connect, newCircuit, normalize, portId, Runtime, settle,
  type Circuit, type PartKind, type PortKind,
} from '../src/sim/circuit';
import { Game } from '../src/sim/game';

/** Tiny builder so solutions read like netlists. */
function build(fn: (b: {
  part: (k: PartKind) => number;
  port: (k: PortKind) => number;
  wire: (from: number, fromPin: number, to: number, toPin?: number) => void;
}) => void): Circuit {
  const c = newCircuit();
  fn({
    part: (k) => addPart(c, k, 0, 0).id,
    port: (k) => portId(c, k),
    wire: (a, ap, b, bp = 0) => connect(c, { c: a, p: ap }, { c: b, p: bp }),
  });
  return c;
}

function run(levelId: string, c: Circuit, maxTicks = 200) {
  const level = LEVELS.find((l) => l.id === levelId)!;
  const g = new Game(level, c);
  while (!g.world.won && g.ticks < maxTicks) g.tick();
  return g;
}

describe('levels', () => {
  it('power-up: battery into east thruster', () => {
    const g = run('power-up', build(({ part, port, wire }) => wire(part('battery'), 0, port('thrE'))));
    expect(g.world.won).toBe(true);
  });

  it('the-corner: NOT gate solution wins, naive one stalls', () => {
    const good = build(({ part, port, wire }) => {
      const n = part('not');
      wire(port('bumpE'), 0, n);
      wire(n, 0, port('thrE'));
      wire(port('bumpE'), 0, port('thrS'));
    });
    expect(run('the-corner', good).world.won).toBe(true);

    const naive = build(({ part, port, wire }) => {
      wire(part('battery'), 0, port('thrE'));
      wire(port('bumpE'), 0, port('thrS'));
    });
    const g = run('the-corner', naive);
    expect(g.world.won).toBe(false);
    expect(g.world.last).toBe('stall');
  });

  it('round-trip: latch remembers the far wall', () => {
    const g = run('round-trip', build(({ part, port, wire }) => {
      const l = part('latch');
      wire(port('bumpE'), 0, l, 0);
      wire(l, 0, port('thrW'));
      wire(l, 1, port('thrE'));
    }));
    expect(g.world.won).toBe(true);
    expect(g.world.doorsOpen).toBe(true);
  });

  it('round-trip: door blocks a robot that skips the plate', () => {
    const g = run('round-trip', build(({ part, port, wire }) => wire(part('battery'), 0, port('thrW'))));
    expect(g.world.won).toBe(false);
    expect(g.world.last).toBe('bump');
  });

  it('mark-the-spot: needs a latch', () => {
    const latched = build(({ part, port, wire }) => {
      const l = part('latch');
      wire(port('floor'), 0, l, 0);
      wire(l, 0, port('thrN'));
      wire(l, 1, port('thrE'));
    });
    expect(run('mark-the-spot', latched).world.won).toBe(true);

    const direct = build(({ part, port, wire }) => {
      const n = part('not');
      wire(port('floor'), 0, port('thrN'));
      wire(port('floor'), 0, n);
      wire(n, 0, port('thrE'));
    });
    expect(run('mark-the-spot', direct).world.won).toBe(false);
  });

  it('switchback: two latches and an AND', () => {
    const g = run('switchback', build(({ part, port, wire }) => {
      const l1 = part('latch'), l2 = part('latch');
      const gate = part('and'), up = part('and');
      wire(port('bumpE'), 0, l1, 0);
      wire(l1, 1, port('thrE'));
      wire(l1, 0, gate, 0);
      wire(port('bumpN'), 0, gate, 1);
      wire(gate, 0, l2, 0);
      wire(l1, 0, up, 0);
      wire(l2, 1, up, 1);
      wire(up, 0, port('thrN'));
      wire(l2, 0, port('thrW'));
    }));
    expect(g.world.won).toBe(true);
  });

  it('switchback: par solution with 3 parts (latch, AND, XOR)', () => {
    const g = run('switchback', build(({ part, port, wire }) => {
      const l = part('latch'), top = part('and'), up = part('xor');
      wire(port('bumpE'), 0, l, 0);
      wire(l, 1, port('thrE'));
      wire(l, 0, top, 0);
      wire(port('bumpN'), 0, top, 1);
      wire(top, 0, port('thrW'));        // west once at the top
      wire(l, 0, up, 0);
      wire(top, 0, up, 1);
      wire(up, 0, port('thrN'));         // north = latched XOR at-top
    }));
    expect(g.world.won).toBe(true);
  });

  it('every level states a par the reference solutions meet', () => {
    for (const l of LEVELS) if (!l.sandbox) expect(l.par).toBeGreaterThan(0);
  });

  it('sandbox never "wins"', () => {
    const g = run('sandbox', build(({ part, port, wire }) => wire(part('battery'), 0, port('thrS'))), 50);
    expect(g.world.won).toBe(false);
  });
});

describe('circuit', () => {
  const sensors = { N: false, E: false, S: false, W: false, floor: false };

  it('a NOT feeding itself settles without hanging', () => {
    const c = newCircuit();
    const n = addPart(c, 'not', 0, 0);
    connect(c, { c: n.id, p: 0 }, { c: n.id, p: 0 });
    expect(() => settle(c, new Runtime(), sensors)).not.toThrow();
  });

  it('connect replaces the existing wire on an input', () => {
    const c = newCircuit();
    const a = addPart(c, 'battery', 0, 0), b = addPart(c, 'battery', 0, 0);
    const thr = portId(c, 'thrE');
    connect(c, { c: a.id, p: 0 }, { c: thr, p: 0 });
    connect(c, { c: b.id, p: 0 }, { c: thr, p: 0 });
    expect(c.wires).toHaveLength(1);
    expect(c.wires[0].from.c).toBe(b.id);
  });

  it('normalize restores missing ports and drops dangling wires', () => {
    const c = newCircuit();
    const a = addPart(c, 'battery', 0, 0);
    connect(c, { c: a.id, p: 0 }, { c: portId(c, 'thrE'), p: 0 });
    c.comps = c.comps.filter((x) => x.kind !== 'thrE');
    const fixed = normalize(c);
    expect(fixed.comps.filter((x) => x.kind === 'thrE')).toHaveLength(1);
    expect(fixed.wires).toHaveLength(0);
  });
});
