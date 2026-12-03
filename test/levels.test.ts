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

  // ---------- levels 6–11 ----------

  /** Solution must win and use no more parts than the level's par. */
  function solves(levelId: string, c: Circuit) {
    const g = run(levelId, c, 400);
    const level = LEVELS.find((l) => l.id === levelId)!;
    const parts = c.comps.filter((x) => !x.kind.startsWith('bump') && !x.kind.startsWith('thr') && x.kind !== 'floor').length;
    expect(g.world.won, `${levelId} not solved; robot ended at ${g.world.x},${g.world.y} (${g.world.last})`).toBe(true);
    expect(parts).toBeLessThanOrEqual(level.par!);
  }

  it('fork: OR of BUMP E and FLOOR', () => {
    solves('fork', build(({ part, port, wire }) => {
      const or = part('or'), not = part('not');
      wire(port('bumpE'), 0, or, 0);
      wire(port('floor'), 0, or, 1);
      wire(or, 0, port('thrS'));
      wire(or, 0, not);
      wire(not, 0, port('thrE'));
    }));
  });

  it('fork: turning on walls alone, or markers alone, hits a dead end', () => {
    const wallsOnly = build(({ part, port, wire }) => {
      const n = part('not');
      wire(port('bumpE'), 0, n);
      wire(n, 0, port('thrE'));
      wire(port('bumpE'), 0, port('thrS'));
    });
    expect(run('fork', wallsOnly, 400).world.won).toBe(false);
    const markersOnly = build(({ part, port, wire }) => {
      const n = part('not');
      wire(port('floor'), 0, n);
      wire(n, 0, port('thrE'));
      wire(port('floor'), 0, port('thrS'));
    });
    expect(run('fork', markersOnly, 400).world.won).toBe(false);
  });

  it('ping-pong: latch set by BUMP E, reset by BUMP W', () => {
    solves('ping-pong', build(({ part, port, wire }) => {
      const l = part('latch');
      wire(port('bumpE'), 0, l, 0);
      wire(port('bumpW'), 0, l, 1);
      wire(l, 0, port('thrW'));
      wire(l, 1, port('thrE'));
    }));
  });

  it('ping-pong: the Round Trip circuit gets stuck at the plate', () => {
    const g = run('ping-pong', build(({ part, port, wire }) => {
      const l = part('latch');
      wire(port('bumpE'), 0, l, 0);
      wire(l, 0, port('thrW'));
      wire(l, 1, port('thrE'));
    }), 400);
    expect(g.world.won).toBe(false);
    expect(g.world.doorsOpen).toBe(true);
  });

  it('clockwork: clock zig-zag reaches the open-floor exit', () => {
    solves('clockwork', build(({ part, port, wire }) => {
      const clk = part('clock'), not = part('not');
      wire(clk, 0, port('thrE'));
      wire(clk, 0, not);
      wire(not, 0, port('thrN'));
    }));
  });

  it('clockwork: wall-following never crosses the exit', () => {
    // east to the wall, then north to the wall, then west…
    const g = run('clockwork', build(({ part, port, wire }) => {
      const a = part('latch'), b = part('latch'), up = part('and');
      wire(port('bumpE'), 0, a, 0);
      wire(a, 1, port('thrE'));
      wire(a, 0, up, 0);
      wire(b, 1, up, 1);
      wire(up, 0, port('thrN'));
      wire(port('bumpN'), 0, b, 0);
      wire(b, 0, port('thrW'));
    }), 400);
    expect(g.world.won).toBe(false);
  });

  it('gatekeeper: plate first, then back to the marker and up', () => {
    solves('gatekeeper', build(({ part, port, wire }) => {
      const l1 = part('latch'), l2 = part('latch'), set2 = part('and'), west = part('and');
      wire(port('bumpE'), 0, l1, 0);
      wire(l1, 1, port('thrE'));
      wire(l1, 0, set2, 0);
      wire(port('floor'), 0, set2, 1);
      wire(set2, 0, l2, 0);
      wire(l2, 0, port('thrN'));
      wire(l1, 0, west, 0);
      wire(l2, 1, west, 1);
      wire(west, 0, port('thrW'));
    }));
  });

  it('gatekeeper: turning at the marker on the way out hits the locked door', () => {
    const g = run('gatekeeper', build(({ part, port, wire }) => {
      const l = part('latch');
      wire(port('floor'), 0, l, 0);
      wire(l, 0, port('thrN'));
      wire(l, 1, port('thrE'));
    }), 400);
    expect(g.world.won).toBe(false);
    expect(g.world.doorsOpen).toBe(false);
  });

  it('count-to-two: three-latch counter', () => {
    solves('count-to-two', build(({ part, port, wire }) => {
      const a = part('latch'), b = part('latch'), c = part('latch');
      const notFloor = part('not'), left = part('and'), second = part('and');
      wire(port('floor'), 0, a, 0);
      wire(port('floor'), 0, notFloor);
      wire(a, 0, left, 0);
      wire(notFloor, 0, left, 1);
      wire(left, 0, b, 0);
      wire(b, 0, second, 0);
      wire(port('floor'), 0, second, 1);
      wire(second, 0, c, 0);
      wire(c, 0, port('thrN'));
      wire(c, 1, port('thrE'));
    }));
  });

  it('count-to-two: turning at the first marker is a dead end', () => {
    const g = run('count-to-two', build(({ part, port, wire }) => {
      const l = part('latch');
      wire(port('floor'), 0, l, 0);
      wire(l, 0, port('thrN'));
      wire(l, 1, port('thrE'));
    }), 400);
    expect(g.world.won).toBe(false);
  });

  it('spiral: three chained latches', () => {
    solves('spiral', build(({ part, port, wire }) => {
      const a = part('latch'), b = part('latch'), c = part('latch');
      const setB = part('and'), setC = part('and'), south = part('and'), west = part('and');
      wire(port('bumpE'), 0, a, 0);
      wire(a, 0, setB, 0);
      wire(port('bumpS'), 0, setB, 1);
      wire(setB, 0, b, 0);
      wire(b, 0, setC, 0);
      wire(port('bumpW'), 0, setC, 1);
      wire(setC, 0, c, 0);
      wire(a, 1, port('thrE'));
      wire(a, 0, south, 0);
      wire(b, 1, south, 1);
      wire(south, 0, port('thrS'));
      wire(b, 0, west, 0);
      wire(c, 1, west, 1);
      wire(west, 0, port('thrW'));
      wire(c, 0, port('thrN'));
    }));
  });

  it('spiral: the Switchback-style chain without ANDs on the sets misfires', () => {
    // Set latch B straight from BUMP S: it's already on at the start.
    const g = run('spiral', build(({ part, port, wire }) => {
      const a = part('latch'), b = part('latch'), south = part('and');
      wire(port('bumpE'), 0, a, 0);
      wire(port('bumpS'), 0, b, 0);
      wire(a, 1, port('thrE'));
      wire(a, 0, south, 0);
      wire(b, 1, south, 1);
      wire(south, 0, port('thrS'));
      wire(b, 0, port('thrW'));
    }), 400);
    expect(g.world.won).toBe(false);
  });

  // ---------- XOR, DELAY, wall follower ----------

  it('crossroads: XOR for south, AND for north', () => {
    solves('crossroads', build(({ part, port, wire }) => {
      const x = part('xor'), a = part('and'), or = part('or'), not = part('not');
      wire(port('bumpE'), 0, x, 0);
      wire(port('floor'), 0, x, 1);
      wire(x, 0, port('thrS'));
      wire(port('bumpE'), 0, a, 0);
      wire(port('floor'), 0, a, 1);
      wire(a, 0, port('thrN'));
      wire(port('bumpE'), 0, or, 0);
      wire(port('floor'), 0, or, 1);
      wire(or, 0, not);
      wire(not, 0, port('thrE'));
    }));
  });

  it('crossroads: the Fork in the Road (OR) solution drops into a dead end', () => {
    const g = run('crossroads', build(({ part, port, wire }) => {
      const or = part('or'), not = part('not');
      wire(port('bumpE'), 0, or, 0);
      wire(port('floor'), 0, or, 1);
      wire(or, 0, port('thrS'));
      wire(or, 0, not);
      wire(not, 0, port('thrE'));
    }), 400);
    expect(g.world.won).toBe(false);
  });

  it('echo: DELAY of FLOOR turns north one step late', () => {
    solves('echo', build(({ part, port, wire }) => {
      const d = part('delay'), not = part('not');
      wire(port('floor'), 0, d);
      wire(d, 0, port('thrN'));
      wire(d, 0, not);
      wire(not, 0, port('thrE'));
    }));
  });

  it('echo: turning north at the marker and then east into the exit is walled off', () => {
    const g = run('echo', build(({ part, port, wire }) => {
      const l = part('latch'), or = part('or');
      wire(port('floor'), 0, l, 0);
      wire(l, 0, port('thrN'));
      wire(l, 1, or, 0);
      wire(port('bumpN'), 0, or, 1);
      wire(or, 0, port('thrE'));
    }), 400);
    expect(g.world.won).toBe(false);
  });

  it('echo: turning at the marker, or at any opening, is a dead end', () => {
    const atMarker = build(({ part, port, wire }) => {
      const l = part('latch');
      wire(port('floor'), 0, l, 0);
      wire(l, 0, port('thrN'));
      wire(l, 1, port('thrE'));
    });
    expect(run('echo', atMarker, 400).world.won).toBe(false);
    const anyOpening = build(({ part, port, wire }) => {
      const not = part('not');
      wire(port('bumpN'), 0, not);
      wire(not, 0, port('thrN'));
      wire(port('bumpN'), 0, port('thrE'));
    });
    expect(run('echo', anyOpening, 400).world.won).toBe(false);
  });

  /** thrust d = NOT(bump d OR DELAY(thrust opposite d)) */
  function corridorFollower() {
    return build(({ part, port, wire }) => {
      const dirs = ['N', 'E', 'S', 'W'] as const;
      const opp = { N: 'S', E: 'W', S: 'N', W: 'E' } as const;
      const or: Record<string, number> = {}, not: Record<string, number> = {}, delay: Record<string, number> = {};
      for (const d of dirs) { or[d] = part('or'); not[d] = part('not'); delay[d] = part('delay'); }
      for (const d of dirs) {
        wire(port(`bump${d}`), 0, or[d], 0);
        wire(delay[opp[d]], 0, or[d], 1);
        wire(or[d], 0, not[d]);
        wire(not[d], 0, port(`thr${d}`));
        wire(not[d], 0, delay[d]);
      }
    });
  }

  it('wall-follower: never step back the way you came', () => {
    solves('wall-follower', corridorFollower());
  });

  it('wall-follower: without memory the robot freezes between forward and back', () => {
    const g = run('wall-follower', build(({ part, port, wire }) => {
      for (const d of ['N', 'E', 'S', 'W'] as const) {
        const n = part('not');
        wire(port(`bump${d}`), 0, n);
        wire(n, 0, port(`thr${d}`));
      }
    }), 400);
    expect(g.world.won).toBe(false);
    // East and west are both open, so the opposite thrusters cancel out on the second tile.
    expect([g.world.x, g.world.y, g.world.last]).toEqual([2, 1, 'idle']);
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

describe('delay', () => {
  const sensors = { N: false, E: false, S: false, W: false, floor: false };

  it('outputs last tick’s input, and previews do not advance it', () => {
    const c = newCircuit();
    const sw = addPart(c, 'switch', 0, 0);
    const d = addPart(c, 'delay', 0, 0);
    connect(c, { c: sw.id, p: 0 }, { c: d.id, p: 0 });
    const rt = new Runtime();
    sw.on = true;
    settle(c, rt, sensors); // preview: nothing committed
    settle(c, rt, sensors);
    expect(rt.output(d.id, 0)).toBe(false);
    settle(c, rt, sensors, true); // tick 1 captures "on"
    expect(rt.output(d.id, 0)).toBe(false);
    sw.on = false;
    settle(c, rt, sensors, true); // tick 2 shows tick 1's input
    expect(rt.output(d.id, 0)).toBe(true);
    settle(c, rt, sensors, true); // tick 3 shows tick 2's input
    expect(rt.output(d.id, 0)).toBe(false);
  });
});
