import { describe, expect, it } from 'vitest';
import { LEVELS } from '../src/levels';
import {
  addChip, addPart, connect, newCircuit, portId, Runtime, setChips, settle,
  normalize, type ChipDef, type Circuit, type Comp, type Dir, type PartKind, type Wire,
} from '../src/sim/circuit';
import {
  chipShape, checkChipDef, duplicate, fromEditBoard, makeChip, pinOrder, planChipImport, remapPins, renameChipRefs, toEditBoard, unpackChip, usedChips,
} from '../src/sim/chips';
import { Game } from '../src/sim/game';

const sensors = { N: false, E: false, S: false, W: false, floor: false };

/** One direction of the right-hand rule (11 parts). Inputs A–G, outputs 1 = thrust, 2 = heading. */
function rightHandSide(): ChipDef {
  const comps: Comp[] = [];
  const add = (id: number, kind: PartKind) => comps.push({ id, kind, x: 0, y: 0 });
  // 1 t1 = H_d & bR · 2 k = bB & bR · 3 t2 = H_R & k · 4 k2 = k & bL · 5 t3 = H_B & k2
  // 6 o1 = H_L | t1 · 7 o2 = t2 | t3 · 8 o = o1 | o2 · 9 n = !b_d · 10 thrust = n & o · 11 H_d = DELAY(thrust)
  for (const id of [1, 2, 3, 4, 5, 10]) add(id, 'and');
  for (const id of [6, 7, 8]) add(id, 'or');
  add(9, 'not');
  add(11, 'delay');
  const w = (a: number, b: number, bp = 0): Wire => ({ from: { c: a, p: 0 }, to: { c: b, p: bp } });
  return {
    id: 'rh-side', name: 'RIGHT HAND',
    inputs: ['A', 'B', 'C', 'D', 'E', 'F', 'G'], outputs: ['1', '2'],
    body: {
      comps,
      wires: [w(11, 1, 0), w(2, 3, 1), w(2, 4, 0), w(4, 5, 1), w(1, 6, 1), w(3, 7, 0), w(5, 7, 1),
        w(6, 8, 0), w(7, 8, 1), w(9, 10, 0), w(8, 10, 1), w(10, 11, 0)],
    },
    ins: [
      [{ c: 6, p: 0 }],                  // A heading = left of d
      [{ c: 3, p: 0 }],                  // B heading = right of d
      [{ c: 5, p: 0 }],                  // C heading = behind d
      [{ c: 9, p: 0 }],                  // D bump d
      [{ c: 1, p: 1 }, { c: 2, p: 1 }],  // E bump right of d
      [{ c: 2, p: 0 }],                  // F bump behind d
      [{ c: 4, p: 1 }],                  // G bump left of d
    ],
    outs: [{ c: 10, p: 0 }, { c: 11, p: 0 }],
  };
}

const R: Record<Dir, Dir> = { N: 'E', E: 'S', S: 'W', W: 'N' };
const L: Record<Dir, Dir> = { N: 'W', E: 'N', S: 'E', W: 'S' };
const B: Record<Dir, Dir> = { N: 'S', E: 'W', S: 'N', W: 'E' };

function labyrinthSolution(): Circuit {
  const c = newCircuit();
  const chip: Record<string, number> = {};
  for (const d of ['N', 'E', 'S', 'W'] as Dir[]) chip[d] = addChip(c, 'rh-side', 0, 0).id;
  const power = addPart(c, 'battery', 0, 0), dly = addPart(c, 'delay', 0, 0);
  const first = addPart(c, 'not', 0, 0), start = addPart(c, 'or', 0, 0);
  connect(c, { c: power.id, p: 0 }, { c: dly.id, p: 0 });
  connect(c, { c: dly.id, p: 0 }, { c: first.id, p: 0 });
  for (const d of ['N', 'E', 'S', 'W'] as Dir[]) {
    const to = (p: number) => ({ c: chip[d], p });
    const heading = (of: Dir) => ({ c: chip[of], p: 1 });
    if (d === 'E') {
      // Pretend the first tick's heading is north: OR it into E's "heading = left of me".
      connect(c, heading('N'), { c: start.id, p: 0 });
      connect(c, { c: first.id, p: 0 }, { c: start.id, p: 1 });
      connect(c, { c: start.id, p: 0 }, to(0));
    } else {
      connect(c, heading(L[d]), to(0));
    }
    connect(c, heading(R[d]), to(1));
    connect(c, heading(B[d]), to(2));
    connect(c, { c: portId(c, `bump${d}`), p: 0 }, to(3));
    connect(c, { c: portId(c, `bump${R[d]}`), p: 0 }, to(4));
    connect(c, { c: portId(c, `bump${B[d]}`), p: 0 }, to(5));
    connect(c, { c: portId(c, `bump${L[d]}`), p: 0 }, to(6));
    connect(c, { c: chip[d], p: 0 }, { c: portId(c, `thr${d}`), p: 0 });
  }
  return c;
}

describe('labyrinth', () => {
  it('four right-hand chips solve the maze, at par', () => {
    setChips([rightHandSide()]);
    const level = LEVELS.find((l) => l.id === 'labyrinth')!;
    const c = labyrinthSolution();
    const g = new Game(level, c);
    while (!g.world.won && g.ticks < 300) g.tick();
    expect(g.world.won, `ended at ${g.world.x},${g.world.y} after ${g.ticks} (${g.world.last})`).toBe(true);
    expect(g.ticks).toBe(64);
    expect(c.comps.filter((x) => x.kind !== 'chip' ? !x.kind.match(/^(bump|thr|floor)/) : true).length)
      .toBeLessThanOrEqual(level.par!);
  });

  it('the Wall Follower corridor circuit gets lost at the first junction', () => {
    setChips([]);
    const level = LEVELS.find((l) => l.id === 'labyrinth')!;
    const c = newCircuit();
    const or: Record<string, number> = {}, not: Record<string, number> = {}, d: Record<string, number> = {};
    for (const k of ['N', 'E', 'S', 'W'] as Dir[]) {
      or[k] = addPart(c, 'or', 0, 0).id; not[k] = addPart(c, 'not', 0, 0).id; d[k] = addPart(c, 'delay', 0, 0).id;
    }
    for (const k of ['N', 'E', 'S', 'W'] as Dir[]) {
      connect(c, { c: portId(c, `bump${k}`), p: 0 }, { c: or[k], p: 0 });
      connect(c, { c: d[B[k]], p: 0 }, { c: or[k], p: 1 });
      connect(c, { c: or[k], p: 0 }, { c: not[k], p: 0 });
      connect(c, { c: not[k], p: 0 }, { c: portId(c, `thr${k}`), p: 0 });
      connect(c, { c: not[k], p: 0 }, { c: d[k], p: 0 });
    }
    const g = new Game(level, c);
    while (!g.world.won && g.ticks < 300) g.tick();
    expect(g.world.won).toBe(false);
  });
});

describe('chips', () => {
  /** POWER → NOT → [AND] ← switch, AND → THRUST E. Selecting NOT + AND makes a 2-input chip. */
  function sample() {
    const c = newCircuit();
    const pw = addPart(c, 'battery', 200, 200), sw = addPart(c, 'switch', 200, 300);
    const not = addPart(c, 'not', 300, 200), and = addPart(c, 'and', 400, 250);
    connect(c, { c: pw.id, p: 0 }, { c: not.id, p: 0 });
    connect(c, { c: not.id, p: 0 }, { c: and.id, p: 0 });
    connect(c, { c: sw.id, p: 0 }, { c: and.id, p: 1 });
    connect(c, { c: and.id, p: 0 }, { c: portId(c, 'thrE'), p: 0 });
    return { c, pw, sw, not, and };
  }

  it('makes a chip from the wires crossing the selection', () => {
    const { c, not, and } = sample();
    expect(chipShape(c, [not.id, and.id])).toMatchObject({ inputs: 2, outputs: 1, parts: 2 });
    const r = makeChip(c, [not.id, and.id, portId(c, 'thrE')], 'GATE', 'g1');
    if (!r.ok) throw new Error(r.error);
    expect(r.def.inputs).toEqual(['A', 'B']);
    expect(r.def.outputs).toEqual(['1']);
    expect(c.comps.some((x) => x.id === not.id || x.id === and.id)).toBe(false);
    expect(c.comps.some((x) => x.kind === 'thrE')).toBe(true); // ports are never swallowed
    expect(c.wires.filter((w) => w.to.c === r.instance.id)).toHaveLength(2);
  });

  it('a chip behaves exactly like the parts it replaced', () => {
    const run = (c: Circuit, on: boolean) => {
      const sw = c.comps.find((x) => x.kind === 'switch')!;
      sw.on = on;
      return settle(c, new Runtime(), sensors).E;
    };
    for (const on of [false, true]) {
      const plain = sample();
      const chipped = sample();
      const r = makeChip(chipped.c, [chipped.not.id, chipped.and.id], 'GATE', 'g2');
      if (!r.ok) throw new Error(r.error);
      setChips([r.def]);
      expect(run(chipped.c, on)).toBe(run(plain.c, on));
    }
  });

  it('uses custom pin names, falling back to defaults for blanks', () => {
    const { c, not, and } = sample();
    const r = makeChip(c, [not.id, and.id], 'GATE', 'g4', { inputs: [' wall', ''], outputs: ['turnxx'] });
    if (!r.ok) throw new Error(r.error);
    expect(r.def.inputs).toEqual(['WALL', 'B']);
    expect(r.def.outputs).toEqual(['TURN']);
  });

  it('unpacking restores the same wiring', () => {
    const { c, not, and } = sample();
    const r = makeChip(c, [not.id, and.id], 'GATE', 'g3');
    if (!r.ok) throw new Error(r.error);
    setChips([r.def]);
    const ids = unpackChip(c, r.instance.id);
    expect(ids).toHaveLength(2);
    expect(c.comps.some((x) => x.kind === 'chip')).toBe(false);
    expect(c.wires).toHaveLength(4);
    const sw = c.comps.find((x) => x.kind === 'switch')!;
    sw.on = true;
    expect(settle(c, new Runtime(), sensors).E).toBe(false); // NOT(power)=0 AND 1
  });

  it('refuses a selection with no outputs', () => {
    const c = newCircuit();
    const a = addPart(c, 'and', 300, 300);
    const r = makeChip(c, [a.id], 'X', 'x');
    expect(r.ok).toBe(false);
  });

  it('nested chips flatten and report every chip they use', () => {
    const { c, not, and } = sample();
    const inner = makeChip(c, [not.id, and.id], 'INNER', 'in1');
    if (!inner.ok) throw new Error(inner.error);
    setChips([inner.def]);
    const sw = c.comps.find((x) => x.kind === 'switch')!;
    const outer = makeChip(c, [inner.instance.id, sw.id], 'OUTER', 'out1');
    if (!outer.ok) throw new Error(outer.error);
    setChips([inner.def, outer.def]);
    expect([...usedChips(c.comps)].sort()).toEqual(['in1', 'out1']);
    expect(settle(c, new Runtime(), sensors).E).toBe(false);
  });

  it('duplicate copies parts and the wires between them', () => {
    const { c, not, and } = sample();
    const before = c.wires.length;
    const ids = duplicate(c, [not.id, and.id]);
    expect(ids).toHaveLength(2);
    expect(c.wires.length).toBe(before + 1); // only NOT→AND is internal
  });

  it('validates chip definitions from files', () => {
    const def = rightHandSide();
    expect(checkChipDef(JSON.parse(JSON.stringify(def)), () => undefined)).toEqual(def);
    expect(() => checkChipDef({ ...def, id: '../../etc' }, () => undefined)).toThrow();
    expect(() => checkChipDef({ ...def, outs: [{ c: 99, p: 0 }, { c: 11, p: 0 }] }, () => undefined)).toThrow();
    const selfNested = { ...def, body: { ...def.body, comps: [...def.body.comps, { id: 50, kind: 'chip', chip: def.id, x: 0, y: 0 }] } };
    expect(() => checkChipDef(selfNested, () => undefined)).toThrow();
  });
});

describe('chip editor', () => {
  /** A chip with inputs A, B feeding an AND, whose output is the chip's only output. */
  function andChip(): ChipDef {
    return {
      id: 'and2', name: 'BOTH', inputs: ['A', 'B'], outputs: ['Q'],
      body: { comps: [{ id: 1, kind: 'and', x: 0, y: 0 }], wires: [] },
      ins: [[{ c: 1, p: 0 }], [{ c: 1, p: 1 }]],
      outs: [{ c: 1, p: 0 }],
    };
  }

  it('round-trips a chip through the editing board unchanged', () => {
    const def = andChip();
    const { circuit, orig } = toEditBoard(def);
    expect(circuit.comps.filter((x) => x.kind === 'pinIn').map((x) => x.name)).toEqual(['A', 'B']);
    const r = fromEditBoard(circuit, def, orig, 'BOTH');
    if (!r.ok) throw new Error(r.error);
    expect(r.def).toEqual(def);
    expect([...r.inMap]).toEqual([[0, 0], [1, 1]]);
  });

  it('lets the chip be tested on its board', () => {
    const { circuit } = toEditBoard(andChip());
    const [a, b] = pinOrder(circuit, 'pinIn');
    const rt = new Runtime();
    const out = () => circuit.comps.find((x) => x.kind === 'pinOut')!;
    const lit = () => {
      settle(circuit, rt, sensors);
      const w = circuit.wires.find((x) => x.to.c === out().id)!;
      return rt.output(w.from.c, w.from.p);
    };
    expect(lit()).toBe(false);
    a.on = true;
    expect(lit()).toBe(false);
    b.on = true;
    expect(lit()).toBe(true);
  });

  it('renames and reorders pins, and wires on existing chips follow', () => {
    const def = andChip();
    const { circuit, orig } = toEditBoard(def);
    const [a, b] = pinOrder(circuit, 'pinIn');
    a.name = 'WALL';
    a.y = 400; // drag A below B
    b.y = 100;
    const r = fromEditBoard(circuit, def, orig, 'both ');
    if (!r.ok) throw new Error(r.error);
    expect(r.def.inputs).toEqual(['B', 'WALL']);
    expect(r.def.ins[1]).toEqual([{ c: 1, p: 0 }]);
    expect(r.def.name).toBe('BOTH');
    expect([...r.inMap]).toEqual([[1, 0], [0, 1]]);

    // A board using the chip: whatever fed old pin 0 now feeds pin 1.
    const c = newCircuit();
    const chip = addChip(c, def.id, 300, 200);
    const sw = addPart(c, 'switch', 200, 200);
    connect(c, { c: sw.id, p: 0 }, { c: chip.id, p: 0 });
    connect(c, { c: chip.id, p: 0 }, { c: portId(c, 'thrE'), p: 0 });
    c.wires = remapPins(c.comps, c.wires, def.id, r.inMap, r.outMap);
    expect(c.wires.find((w) => w.from.c === sw.id)!.to).toEqual({ c: chip.id, p: 1 });
  });

  it('drops wires to deleted pins and keeps a chip with a new pin working', () => {
    const def = andChip();
    const { circuit, orig } = toEditBoard(def);
    circuit.comps = circuit.comps.filter((x) => x.name !== 'B'); // delete input B
    circuit.wires = circuit.wires.filter((w) => circuit.comps.some((x) => x.id === w.from.c) && circuit.comps.some((x) => x.id === w.to.c));
    const r = fromEditBoard(circuit, def, orig, 'X');
    if (!r.ok) throw new Error(r.error);
    expect(r.def.inputs).toEqual(['A']);
    expect(r.inMap.has(1)).toBe(false);
    const c = newCircuit();
    const chip = addChip(c, def.id, 300, 200);
    const sw = addPart(c, 'switch', 200, 200);
    connect(c, { c: sw.id, p: 0 }, { c: chip.id, p: 1 });
    c.wires = remapPins(c.comps, c.wires, def.id, r.inMap, r.outMap);
    expect(c.wires).toHaveLength(0);
  });

  it('refuses an input wired straight to an output, and a chip with no output', () => {
    const def = andChip();
    const { circuit, orig } = toEditBoard(def);
    const a = pinOrder(circuit, 'pinIn')[0], q = pinOrder(circuit, 'pinOut')[0];
    const bad = structuredClone(circuit);
    bad.wires.push({ from: { c: a.id, p: 0 }, to: { c: q.id, p: 0 } });
    expect(fromEditBoard(bad, def, orig, 'X').ok).toBe(false);
    const none = structuredClone(circuit);
    none.comps = none.comps.filter((x) => x.kind !== 'pinOut');
    expect(fromEditBoard(none, def, orig, 'X').ok).toBe(false);
  });

  it('allows an unwired output (always off) and normalizes boards without adding robot ports', () => {
    const def = andChip();
    const { circuit, orig } = toEditBoard(def);
    circuit.wires = circuit.wires.filter((w) => circuit.comps.find((x) => x.id === w.to.c)?.kind !== 'pinOut');
    const r = fromEditBoard(circuit, def, orig, 'X');
    if (!r.ok) throw new Error(r.error);
    expect(r.def.outs).toEqual([null]);
    expect(checkChipDef(JSON.parse(JSON.stringify(r.def)), () => undefined).outs).toEqual([null]);
    const n = normalize(circuit, () => undefined, false);
    expect(n.comps.some((x) => x.kind === 'thrE')).toBe(false);
    expect(n.comps.filter((x) => x.kind === 'pinIn')).toHaveLength(2);
  });
});

describe('importing chips', () => {
  const chip = (id: string, extra: Partial<ChipDef> = {}): ChipDef => ({
    id, name: 'BOTH', inputs: ['A', 'B'], outputs: ['Q'],
    body: { comps: [{ id: 1, kind: 'and', x: 0, y: 0 }], wires: [] },
    ins: [[{ c: 1, p: 0 }], [{ c: 1, p: 1 }]], outs: [{ c: 1, p: 0 }], ...extra,
  });
  let n = 0;
  const newId = () => `new-${++n}`;

  it('adds new chips and reuses identical ones', () => {
    expect(planChipImport({}, [chip('a')], newId).add.map((d) => d.id)).toEqual(['a']);
    const plan = planChipImport({ a: chip('a') }, [chip('a')], newId);
    expect(plan.add).toEqual([]);
    expect(plan.rename.size).toBe(0);
  });

  it('adds a changed chip as a copy under a new id and renames the references', () => {
    const edited = chip('a', { inputs: ['X', 'B'] });
    const plan = planChipImport({ a: edited }, [chip('a')], newId);
    expect(plan.add).toHaveLength(1);
    expect(plan.add[0].id).not.toBe('a');
    expect(plan.add[0].name).not.toBe('BOTH');
    expect(plan.rename.get('a')).toBe(plan.add[0].id);
    const comps = renameChipRefs([{ id: 5, kind: 'chip', chip: 'a', x: 0, y: 0 }], plan.rename);
    expect(comps[0].chip).toBe(plan.add[0].id);
    // importing the same old file again finds the copy instead of making another
    const again = planChipImport({ a: edited, [plan.add[0].id]: plan.add[0] }, [chip('a')], newId);
    expect(again.add).toEqual([]);
    expect(again.rename.get('a')).toBe(plan.add[0].id);
  });

  it('renames chips nested inside imported chips', () => {
    const inner = chip('in'), outer = chip('out', { body: { comps: [{ id: 1, kind: 'chip', chip: 'in', x: 0, y: 0 }], wires: [] }, ins: [], outs: [null], inputs: [] });
    const lib = { in: chip('in', { outputs: ['Z'] }), out: chip('out', { name: 'OTHER' }) };
    const plan = planChipImport(lib, [outer, inner], newId);
    const copyOuter = plan.add.find((d) => d.body.comps[0].kind === 'chip')!;
    expect(copyOuter.body.comps[0].chip).toBe(plan.rename.get('in'));
    expect(copyOuter.id).toBe(plan.rename.get('out'));
  });
});
