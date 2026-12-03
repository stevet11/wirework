import { describe, expect, it } from 'vitest';
import { fileName, fromFile, SaveError, toFile, type SavedCircuit } from '../src/saves';
import { addPart, connect, newCircuit, portId } from '../src/sim/circuit';
import { Game } from '../src/sim/game';
import { LEVELS } from '../src/levels';

function cornerSolution(): SavedCircuit {
  const c = newCircuit();
  const n = addPart(c, 'not', 380, 200);
  const sw = addPart(c, 'switch', 300, 380);
  sw.on = true;
  connect(c, { c: portId(c, 'bumpE'), p: 0 }, { c: n.id, p: 0 });
  connect(c, { c: n.id, p: 0 }, { c: portId(c, 'thrE'), p: 0 });
  connect(c, { c: portId(c, 'bumpE'), p: 0 }, { c: portId(c, 'thrS'), p: 0 });
  return { name: 'My corner', level: 'the-corner', savedAt: 1_700_000_000_000, circuit: c };
}

describe('circuit files', () => {
  it('round-trips a circuit that still solves its level', () => {
    const save = cornerSolution();
    const back = fromFile(toFile(save));
    expect(back.name).toBe('My corner');
    expect(back.level).toBe('the-corner');
    expect(back.savedAt).toBe(save.savedAt);
    expect(back.circuit.comps.find((x) => x.kind === 'switch')?.on).toBe(true);

    const g = new Game(LEVELS.find((l) => l.id === 'the-corner')!, back.circuit);
    while (!g.world.won && g.ticks < 100) g.tick();
    expect(g.world.won).toBe(true);
  });

  it('rejects things that are not circuit files', () => {
    expect(() => fromFile('not json')).toThrow(SaveError);
    expect(() => fromFile('{"hello": 1}')).toThrow(/isn’t a Wirework circuit/);
    expect(() => fromFile(JSON.stringify({ format: 'wirework-circuit', version: 99, circuit: {} })))
      .toThrow(/newer version/);
  });

  it('rejects damaged circuit data', () => {
    const file = (circuit: unknown) => JSON.stringify({ format: 'wirework-circuit', version: 1, circuit });
    expect(() => fromFile(file({ comps: 'nope', wires: [] }))).toThrow(SaveError);
    expect(() => fromFile(file({ comps: [{ id: 1, kind: 'laser', x: 0, y: 0 }], wires: [] }))).toThrow(SaveError);
    expect(() => fromFile(file({ comps: [{ id: -3, kind: 'and', x: 0, y: 0 }], wires: [] }))).toThrow(SaveError);
    expect(() => fromFile(file({
      comps: [{ id: 1, kind: 'and', x: 0, y: 0 }, { id: 1, kind: 'or', x: 0, y: 0 }], wires: [],
    }))).toThrow(SaveError);
    const huge = Array.from({ length: 500 }, (_, i) => ({ id: i + 100, kind: 'and', x: 200, y: 200 }));
    expect(() => fromFile(file({ comps: huge, wires: [] }))).toThrow(/too large/);
  });

  it('repairs what it can: missing ports come back, dangling wires go, positions clamp', () => {
    const text = JSON.stringify({
      format: 'wirework-circuit', version: 1, name: '  Hand   edited  ',
      circuit: {
        comps: [{ id: 50, kind: 'battery', x: 99999, y: -40 }],
        wires: [{ from: { c: 50, p: 0 }, to: { c: 777, p: 0 } }],
      },
    });
    const back = fromFile(text);
    expect(back.name).toBe('Hand edited');
    expect(back.circuit.comps.filter((x) => x.kind.startsWith('thr'))).toHaveLength(4);
    expect(back.circuit.wires).toHaveLength(0);
    const battery = back.circuit.comps.find((x) => x.kind === 'battery')!;
    expect(battery.x).toBeLessThanOrEqual(1560);
    expect(battery.y).toBeGreaterThanOrEqual(0);
    expect(back.circuit.nextId).toBeGreaterThan(50);
  });

  it('makes tidy file names', () => {
    expect(fileName(cornerSolution())).toBe('the-corner-my-corner.wirework.json');
  });
});
