import { describe, expect, it } from 'vitest';
import { connect, setChips, type Circuit, type Comp } from '../src/sim/circuit';
import { pinOrder, toEditBoard } from '../src/sim/chips';
import { checkLesson, expectedOutputs, LESSONS, partCount, probeLabel, replayTo, traceProbes, whichRef, type Lesson } from '../src/workshop';

const lesson = (id: string): Lesson => LESSONS.find((l) => l.id === id)!;

/** The empty editing board for a lesson: just its pins. */
function blank(l: Lesson): Circuit {
  const stub = { ...l.reference, body: { comps: [], wires: [] }, ins: l.inputs.map(() => []), outs: l.outputs.map(() => null) };
  return toEditBoard(stub).circuit;
}

function add(c: Circuit, kind: Comp['kind']): Comp {
  const comp: Comp = { id: c.nextId++, kind, x: 300, y: 260 };
  c.comps.push(comp);
  return comp;
}
const pin = (c: Circuit, kind: 'pinIn' | 'pinOut', i: number) => ({ c: pinOrder(c, kind)[i].id, p: 0 });
const out = (c: Comp, p = 0) => ({ c: c.id, p });

describe('workshop', () => {
  it('every reference chip passes its own lesson, within par', () => {
    setChips([whichRef()]);
    for (const l of LESSONS) {
      const r = checkLesson(l, toEditBoard(l.reference).circuit);
      expect(r.solved, l.id).toBe(true);
      expect(r.rows.length, l.id).toBe(l.sequence.length);
      expect(r.parts, l.id).toBeLessThanOrEqual(l.par);
    }
  });

  it('an empty chip fails every lesson that expects an output', () => {
    for (const l of LESSONS) {
      const r = checkLesson(l, blank(l));
      expect(r.solved, l.id).toBe(false);
      expect(r.error).toBeUndefined();
    }
  });

  it('the specs exercise both on and off outputs', () => {
    for (const l of LESSONS) {
      const flat = expectedOutputs(l).flat();
      expect(flat.some(Boolean), l.id).toBe(true);
      expect(flat.some((v) => !v), l.id).toBe(true);
    }
    expect(lesson('which').sequence).toHaveLength(64);
    expect(lesson('right-hand').sequence).toHaveLength(40);
  });

  it('accepts a different correct design (a mux built from XOR)', () => {
    const l = lesson('mux');
    const c = blank(l);
    // Q = A xor (S and (A xor B))
    const x1 = add(c, 'xor'), a1 = add(c, 'and'), x2 = add(c, 'xor');
    connect(c, pin(c, 'pinIn', 0), { c: x1.id, p: 0 });
    connect(c, pin(c, 'pinIn', 1), { c: x1.id, p: 1 });
    connect(c, pin(c, 'pinIn', 2), { c: a1.id, p: 0 });
    connect(c, out(x1), { c: a1.id, p: 1 });
    connect(c, pin(c, 'pinIn', 0), { c: x2.id, p: 0 });
    connect(c, out(a1), { c: x2.id, p: 1 });
    connect(c, out(x2), pin(c, 'pinOut', 0));
    const r = checkLesson(l, c);
    expect(r.solved).toBe(true);
    expect(r.parts).toBe(3);
    expect(r.starred).toBe(true);
  });

  it('replays a board to any tick so the scope can light it', () => {
    const l = lesson('remember');
    const board = toEditBoard(l.reference).circuit;
    const outPin = pinOrder(board, 'pinOut')[0];
    const src = board.wires.find((w) => w.to.c === outPin.id)!.from;
    const want = expectedOutputs(l);
    for (const t of [0, 3, 7]) {
      expect(replayTo(l, board, t).output(src.c, src.p), `tick ${t}`).toBe(want[t][0]);
    }
  });

  it('probes an inner signal tick by tick', () => {
    const l = lesson('pulse'); // PULSE: IN and not (IN one tick ago)
    const board = toEditBoard(l.reference).circuit;
    const delay = board.comps.find((c) => c.kind === 'delay')!;
    const and = board.comps.find((c) => c.kind === 'and')!;
    const trace = traceProbes(l, board, [{ c: delay.id, p: 0 }, { c: and.id, p: 0 }]);
    expect(trace).toHaveLength(l.sequence.length);
    // The delay is the input one tick late; the AND is the lesson's own answer.
    trace.forEach((row, t) => {
      expect(row[0], `delay ${t}`).toBe(t === 0 ? false : l.sequence[t - 1][0]);
      expect(row[1], `and ${t}`).toBe(expectedOutputs(l)[t][0]);
    });
    expect(probeLabel(board, { c: delay.id, p: 0 })).toBe('DELAY');
    expect(probeLabel(board, { c: pinOrder(board, 'pinIn')[0].id, p: 0 })).toBe(l.inputs[0]);
  });

  it('toggle flips once per press and ignores holding', () => {
    const l = lesson('toggle');
    const q = expectedOutputs(l).map((r) => r[0]);
    const presses = l.sequence.filter((r, t) => r[0] && !(t > 0 && l.sequence[t - 1][0])).length;
    const flips = q.filter((v, t) => v !== (t === 0 ? false : q[t - 1])).length;
    expect(flips).toBe(presses);
  });

  it('the new lessons mean what their briefs say', () => {
    const seq = (id: string) => lesson(id).sequence;
    const want = (id: string) => expectedOutputs(lesson(id));
    const at = (a: boolean[][], t: number) => (t >= 0 ? a[t][0] : false);
    const ins = seq('steady').map((r) => r[0]);
    want('steady').forEach((r, t) => expect(r[0], `steady ${t}`).toBe(ins[t] && at(seq('steady'), t - 1) && at(seq('steady'), t - 2)));
    const hin = seq('hold').map((r) => r[0]);
    want('hold').forEach((r, t) => expect(r[0], `hold ${t}`).toBe(hin[t] || at(seq('hold'), t - 1) || at(seq('hold'), t - 2)));
    want('add').forEach((r, t) => {
      const sum = seq('add')[t].filter(Boolean).length;
      expect(r, `add ${t}`).toEqual([sum % 2 === 1, sum >= 2]);
    });
    let q = false;
    want('alarm').forEach((r, t) => {
      const [s, rst] = seq('alarm')[t];
      q = rst ? false : s ? true : q;
      expect(r[0], `alarm ${t}`).toBe(q);
    });
  });

  it('shows which rows are wrong', () => {
    const l = lesson('mux');
    const c = blank(l);
    const and = add(c, 'and'); // A AND B: right only when both agree
    connect(c, pin(c, 'pinIn', 0), { c: and.id, p: 0 });
    connect(c, pin(c, 'pinIn', 1), { c: and.id, p: 1 });
    connect(c, out(and), pin(c, 'pinOut', 0));
    const r = checkLesson(l, c);
    expect(r.solved).toBe(false);
    expect(r.passed).toBeGreaterThan(0);
    expect(r.passed).toBeLessThan(r.rows.length);
    expect(r.rows.filter((x) => !x.ok).every((x) => x.got[0] !== x.expected[0])).toBe(true);
  });

  it('REMEMBER and PULSE depend on time, not just the current inputs', () => {
    const l = lesson('remember');
    const c = blank(l);
    const wire = add(c, 'or'); // Q = D right now (not a tick ago) must fail
    connect(c, pin(c, 'pinIn', 0), { c: wire.id, p: 0 });
    connect(c, out(wire), pin(c, 'pinOut', 0));
    expect(checkLesson(l, c).solved).toBe(false);
  });

  it('RIGHT HAND is solved with WHICH WAY plus one DELAY: a chip counts its insides', () => {
    setChips([whichRef()]);
    const l = lesson('right-hand');
    const c = blank(l);
    const which = add(c, 'chip');
    which.chip = 'ref-which';
    const dly = add(c, 'delay');
    // A, B, C -> HL, HR, HB; D, E, F, G -> BD, BR, BB, BL; DELAY(GO) -> HD
    [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 7]].forEach(([i, p]) => connect(c, pin(c, 'pinIn', i), { c: which.id, p }));
    connect(c, out(which), { c: dly.id, p: 0 });
    connect(c, out(dly), { c: which.id, p: 0 });
    connect(c, out(which), pin(c, 'pinOut', 0));
    connect(c, out(dly), pin(c, 'pinOut', 1));
    const r = checkLesson(l, c);
    expect(r.solved, `${r.passed}/${r.rows.length}`).toBe(true);
    expect(partCount(c)).toBe(11); // WHICH WAY's 10 parts + the DELAY
    expect(r.starred).toBe(true);
  });

  it('refuses a board whose pins were changed', () => {
    const l = lesson('mux');
    const c = blank(l);
    c.comps = c.comps.filter((x) => x.id !== pinOrder(c, 'pinIn')[2].id);
    expect(checkLesson(l, c).error).toMatch(/exactly 3 inputs/);
  });
});
