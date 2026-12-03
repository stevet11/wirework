// The Workshop: short lessons that each build one small chip, checked against a
// table of expected outputs instead of a robot. Pure, no DOM.
import { defOf, isEdgePin, isPort, Runtime, settle, type ChipDef, type Circuit, type PartKind, type PinRef } from './sim/circuit';
import { pinOrder, toEditBoard } from './sim/chips';

export interface Lesson {
  id: string;
  /** The chip the lesson makes, and the name it gets in the chip bar. */
  chip: string;
  title: string;
  brief: string;
  /** From a gentle nudge to nearly the answer. */
  hints: string[];
  inputs: string[];
  outputs: string[];
  /** A working chip. Its outputs on `sequence` are the expected answers. */
  reference: ChipDef;
  /** One entry per tick: the state of every input. */
  sequence: boolean[][];
  /** Parts (a chip counts as one) for a star. */
  par: number;
}

// ---------- running a bench ----------

const NO_SENSORS = { N: false, E: false, S: false, W: false, floor: false };

/** Drives a chip's editing board tick by tick without touching the player's own test clicks. */
export class Bench {
  private readonly board: Circuit;
  private readonly rt = new Runtime();
  private readonly ins;
  private readonly outs;

  constructor(board: Circuit) {
    this.board = structuredClone(board);
    this.ins = pinOrder(this.board, 'pinIn');
    this.outs = pinOrder(this.board, 'pinOut');
  }

  get runtime() { return this.rt; }
  get inputCount() { return this.ins.length; }
  get outputCount() { return this.outs.length; }

  step(inputs: boolean[]): boolean[] {
    this.ins.forEach((p, i) => { p.on = inputs[i] === true; });
    settle(this.board, this.rt, NO_SENSORS, true);
    this.rt.tick++;
    return this.outs.map((p) => {
      const w = this.board.wires.find((x) => x.to.c === p.id);
      return w ? this.rt.output(w.from.c, w.from.p) : false;
    });
  }
}

const specs = new Map<string, boolean[][]>();

/** What the reference chip does on the lesson's sequence. */
export function expectedOutputs(lesson: Lesson): boolean[][] {
  let out = specs.get(lesson.id);
  if (!out) {
    const bench = new Bench(toEditBoard(lesson.reference).circuit);
    out = lesson.sequence.map((row) => bench.step(row));
    specs.set(lesson.id, out);
  }
  return out;
}

/** The signals of a board at the end of tick `tick` (0-based) of the lesson's sequence. */
export function replayTo(lesson: Lesson, board: Circuit, tick: number): Runtime {
  const bench = new Bench(board);
  for (let t = 0; t <= tick && t < lesson.sequence.length; t++) bench.step(lesson.sequence[t]);
  return bench.runtime;
}

/** What each probed output does on every tick of the lesson's sequence. */
export function traceProbes(lesson: Lesson, board: Circuit, probes: PinRef[]): boolean[][] {
  const bench = new Bench(board);
  return lesson.sequence.map((row) => {
    bench.step(row);
    return probes.map((p) => bench.runtime.output(p.c, p.p));
  });
}

/** A short name for a probed output, like "AND 2" (the second AND on the board) or an input pin's own name. */
export function probeLabel(board: Circuit, ref: PinRef): string {
  const comp = board.comps.find((c) => c.id === ref.c);
  if (!comp) return '?';
  if (isEdgePin(comp.kind)) return comp.name ?? (comp.kind === 'pinIn' ? 'IN' : 'OUT');
  const def = defOf(comp);
  const same = board.comps.filter((c) => c.kind === comp.kind && c.chip === comp.chip);
  const n = same.length > 1 ? ` ${same.indexOf(comp) + 1}` : '';
  return `${def.label}${n}${def.outputs.length > 1 ? `.${def.outputs[ref.p]}` : ''}`;
}

export interface LessonRow { inputs: boolean[]; expected: boolean[]; got: boolean[]; ok: boolean }
export interface LessonResult {
  /** Set when the board can't be tested (the pins were changed). */
  error?: string;
  rows: LessonRow[];
  passed: number;
  parts: number;
  /** All rows match. */
  solved: boolean;
  starred: boolean;
}

/** Counts the player's parts: everything except the chip's own pins. */
export const partCount = (c: Circuit) => c.comps.filter((x) => !isEdgePin(x.kind) && !isPort(x.kind)).length;

export function checkLesson(lesson: Lesson, board: Circuit): LessonResult {
  const expected = expectedOutputs(lesson);
  const parts = partCount(board);
  const empty = (error: string): LessonResult => ({ error, rows: [], passed: 0, parts, solved: false, starred: false });
  const bench = new Bench(board);
  if (bench.inputCount !== lesson.inputs.length || bench.outputCount !== lesson.outputs.length) {
    return empty(`This chip needs exactly ${lesson.inputs.length} inputs and ${lesson.outputs.length} outputs. Put the pins back or press Show solution.`);
  }
  const rows = lesson.sequence.map((inputs, t): LessonRow => {
    const got = bench.step(inputs);
    return { inputs, expected: expected[t], got, ok: got.every((v, j) => v === expected[t][j]) };
  });
  const passed = rows.filter((r) => r.ok).length;
  const solved = passed === rows.length;
  return { rows, passed, parts, solved, starred: solved && parts <= lesson.par };
}

// ---------- building reference chips ----------

type W = [from: number, to: number, toPin?: number, fromPin?: number];

function chip(
  id: string, name: string, inputs: string[], outputs: string[],
  kinds: Record<number, PartKind>, wires: W[], ins: [number, number][][], outs: [number, number][],
): ChipDef {
  const ref = ([c, p]: [number, number]): PinRef => ({ c, p });
  return {
    id, name, inputs, outputs,
    body: {
      comps: Object.entries(kinds).map(([k, kind]) => ({ id: Number(k), kind, x: 0, y: 0 })),
      wires: wires.map(([a, b, bp = 0, ap = 0]) => ({ from: { c: a, p: ap }, to: { c: b, p: bp } })),
    },
    ins: ins.map((targets) => targets.map(ref)),
    outs: outs.map(ref),
  };
}

const muxRef = () => chip('ref-mux', 'MUX', ['A', 'B', 'S'], ['Q'],
  { 1: 'not', 2: 'and', 3: 'and', 4: 'or' },
  [[1, 2, 1], [2, 4, 0], [3, 4, 1]],
  [[[2, 0]], [[3, 0]], [[1, 0], [3, 1]]], [[4, 0]]);

const rememberRef = () => chip('ref-remember', 'REMEMBER', ['D'], ['Q'], { 1: 'delay' }, [], [[[1, 0]]], [[1, 0]]);

const pulseRef = () => chip('ref-pulse', 'PULSE', ['IN'], ['P'],
  { 1: 'delay', 2: 'not', 3: 'and' },
  [[1, 2], [2, 3, 1]],
  [[[1, 0], [3, 0]]], [[3, 0]]);

/** Q flips every time IN switches on: the start-of-signal pulse, XORed with Q's own previous value. */
const toggleRef = () => chip('ref-toggle', 'TOGGLE', ['IN'], ['Q'],
  { 1: 'delay', 2: 'not', 3: 'and', 4: 'xor', 5: 'delay' },
  [[1, 2], [2, 3, 1], [3, 4, 0], [5, 4, 1], [4, 5]],
  [[[1, 0], [3, 0]]], [[4, 0]]);

/** Full adder: S = A+B+C mod 2, CO is the carry. */
const addRef = () => chip('ref-add', 'ADD', ['A', 'B', 'C'], ['S', 'CO'],
  { 1: 'xor', 2: 'xor', 3: 'and', 4: 'and', 5: 'or' },
  [[1, 2, 0], [1, 4, 1], [3, 5, 0], [4, 5, 1]],
  [[[1, 0], [3, 0]], [[1, 1], [3, 1]], [[2, 1], [4, 0]]], [[2, 0], [5, 0]]);

/** On only once IN has been on for three ticks in a row. */
const steadyRef = () => chip('ref-steady', 'STEADY', ['IN'], ['Q'],
  { 1: 'delay', 2: 'delay', 3: 'and', 4: 'and' },
  [[1, 2], [1, 3, 1], [2, 4, 1], [3, 4, 0]],
  [[[1, 0], [3, 0]]], [[4, 0]]);

/** On while IN is on, and for two ticks after it goes off. */
const holdRef = () => chip('ref-hold', 'HOLD', ['IN'], ['Q'],
  { 1: 'delay', 2: 'delay', 3: 'or', 4: 'or' },
  [[1, 2], [1, 3, 1], [2, 4, 1], [3, 4, 0]],
  [[[1, 0], [3, 0]]], [[4, 0]]);

/** A latch where reset wins when both S and R are on (the LATCH part alone just holds). */
const alarmRef = () => chip('ref-alarm', 'ALARM', ['S', 'R'], ['Q'],
  { 1: 'not', 2: 'and', 3: 'latch' },
  [[1, 2, 1], [2, 3, 0]],
  [[[2, 0]], [[1, 0], [3, 1]]], [[3, 0]]);

const firstRef = () => chip('ref-first', 'FIRST', ['E', 'A', 'B', 'C'], ['1', '2', '3'],
  { 1: 'and', 2: 'not', 3: 'and', 4: 'and', 5: 'or', 6: 'not', 7: 'and', 8: 'and' },
  [[2, 4, 1], [3, 4, 0], [5, 6], [6, 8, 1], [7, 8, 0]],
  [[[1, 1], [3, 0], [7, 0]], [[1, 0], [2, 0], [5, 0]], [[3, 1], [5, 1]], [[7, 1]]],
  [[1, 0], [4, 0], [8, 0]]);

/** Counts the times IN turns off while EN is on. Outputs 1–3 turn on at the first, second and third. */
export const counterRef = (id = 'ref-counter') => chip(id, 'COUNTER', ['IN', 'EN'], ['1', '2', '3'],
  { 1: 'delay', 2: 'not', 3: 'and', 4: 'and', 5: 'latch', 6: 'latch', 7: 'latch', 8: 'delay', 9: 'delay', 10: 'and', 11: 'and' },
  [[1, 3, 1], [2, 3], [3, 4], [4, 5], [4, 10], [5, 8], [8, 10, 1], [10, 6], [4, 11], [6, 9], [9, 11, 1], [11, 7]],
  [[[1, 0], [2, 0]], [[4, 1]]], [[5, 0], [6, 0], [7, 0]]);

/** The right-hand rule for one direction, without memory: inputs say what the robot did and what it senses. */
export const whichRef = () => chip('ref-which', 'WHICH WAY', ['HD', 'HL', 'HR', 'HB', 'BD', 'BR', 'BB', 'BL'], ['GO'],
  { 1: 'and', 2: 'and', 3: 'and', 4: 'and', 5: 'and', 6: 'or', 7: 'or', 8: 'or', 9: 'not', 10: 'and' },
  [[2, 3, 1], [2, 4, 0], [4, 5, 1], [1, 6, 1], [3, 7, 0], [5, 7, 1], [6, 8, 0], [7, 8, 1], [9, 10, 0], [8, 10, 1]],
  [[[1, 0]], [[6, 0]], [[3, 0]], [[5, 0]], [[9, 0]], [[1, 1], [2, 1]], [[2, 0]], [[4, 1]]], [[10, 0]]);

/** Which-way plus a DELAY of its own thrust: one direction of the right-hand rule. */
export const rightHandRef = (id = 'ref-right-hand') => chip(id, 'RIGHT HAND', ['A', 'B', 'C', 'D', 'E', 'F', 'G'], ['1', '2'],
  { 1: 'and', 2: 'and', 3: 'and', 4: 'and', 5: 'and', 6: 'or', 7: 'or', 8: 'or', 9: 'not', 10: 'and', 11: 'delay' },
  [[11, 1, 0], [2, 3, 1], [2, 4, 0], [4, 5, 1], [1, 6, 1], [3, 7, 0], [5, 7, 1], [6, 8, 0], [7, 8, 1], [9, 10, 0], [8, 10, 1], [10, 11]],
  [[[6, 0]], [[3, 0]], [[5, 0]], [[9, 0]], [[1, 1], [2, 1]], [[2, 0]], [[4, 1]]], [[10, 0], [11, 0]]);

// ---------- input sequences ----------

/** Every combination of n inputs, the last one changing fastest. */
const allRows = (n: number): boolean[][] =>
  Array.from({ length: 2 ** n }, (_, i) => Array.from({ length: n }, (_, b) => ((i >> (n - 1 - b)) & 1) === 1));

const bits = (s: string): boolean[] => s.split('').map((c) => c === '1');

/** Every sensible state for WHICH WAY: the robot was heading one way (or ahead), and any walls. */
function whichRows(): boolean[][] {
  const rows: boolean[][] = [];
  for (let h = 0; h < 4; h++) {
    for (let w = 0; w < 16; w++) {
      rows.push([0, 1, 2, 3].map((i) => i === h).concat([3, 2, 1, 0].map((b) => ((w >> b) & 1) === 1)));
    }
  }
  return rows;
}

/** A fixed, believable run for RIGHT HAND, worked out by the reference chip itself. */
function rightHandSequence(): boolean[][] {
  let seed = 7;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const bench = new Bench(toEditBoard(rightHandRef()).circuit);
  const rows: boolean[][] = [];
  let heading = 0; // 0 = ahead (the chip's own memory), 1..3 = left, right, behind
  for (let t = 0; t < 40; t++) {
    const row = [heading === 1, heading === 2, heading === 3, ...[0, 1, 2, 3].map(() => rnd() < 0.5)];
    rows.push(row);
    const [thrust] = bench.step(row);
    // If it went, it now heads ahead; otherwise another chip must say which way the robot is heading.
    heading = thrust ? 0 : 1 + Math.floor(rnd() * 3);
  }
  return rows;
}

// ---------- the lessons ----------

export const LESSONS: Lesson[] = [
  {
    id: 'mux', chip: 'MUX', title: 'Mux: pick one of two', par: 4,
    brief:
      'A mux chooses between two signals. When S is off, Q copies A. When S is on, Q copies B. ' +
      'Build it inside the chip, and the table on the left turns green row by row. You can also click an input to try it by hand.',
    hints: [
      'Think of S as a gate in front of each signal: A should only get through when S is off, and B only when S is on.',
      'Use one AND for each signal: A AND (NOT S), and B AND S.',
      'Wire both ANDs into an OR. The OR goes to Q. That is four parts: NOT, AND, AND, OR.',
    ],
    inputs: ['A', 'B', 'S'], outputs: ['Q'], reference: muxRef(), sequence: allRows(3),
  },
  {
    id: 'add', chip: 'ADD', title: 'Add: count in binary', par: 5,
    brief:
      'Add three one-bit numbers, A, B and C (C is a carry from the column before). S is the low bit of the total and CO is the ' +
      'carry out: 0+0+0 is 0, 1+0+0 is 1, 1+1+0 is 10 (S off, CO on), and 1+1+1 is 11 (both on). Check the table for every combination.',
    hints: [
      'S is on when an odd number of inputs are on. XOR does that for two inputs, so chain it.',
      'CO is on when at least two inputs are on. A AND B is one way. The other way is C with exactly one of A and B.',
      'S = XOR( XOR(A, B), C ). CO = OR( AND(A, B), AND(C, XOR(A, B)) ). Share the first XOR for five parts.',
    ],
    inputs: ['A', 'B', 'C'], outputs: ['S', 'CO'], reference: addRef(), sequence: allRows(3),
  },
  {
    id: 'remember', chip: 'REMEMBER', title: 'Remember: one tick ago', par: 1,
    brief:
      'A DELAY outputs what its input was one tick ago, which is how a circuit remembers. Make Q show whatever D was on the ' +
      'previous tick. The table runs ticks in order, because clicking inputs in the editor can’t show time passing.',
    hints: [
      'This one needs a single part.',
      'Wire D into a DELAY, and the DELAY into Q.',
    ],
    inputs: ['D'], outputs: ['Q'], reference: rememberRef(), sequence: bits('01101001110').map((b) => [b]),
  },
  {
    id: 'pulse', chip: 'PULSE', title: 'Pulse: just the start', par: 3,
    brief:
      'A signal that stays on for many ticks is hard to count. Make a chip whose output P is on for exactly one tick, ' +
      'the moment IN switches from off to on, and then off again even if IN stays on.',
    hints: [
      'Compare now with a tick ago: it is the start of a signal when IN is on now and was off a tick ago.',
      'DELAY gives you “a tick ago”. NOT turns “was on” into “was off”.',
      'AND( IN, NOT( DELAY(IN) ) ). That is three parts, and IN feeds two of them.',
    ],
    inputs: ['IN'], outputs: ['P'], reference: pulseRef(), sequence: bits('001110100110').map((b) => [b]),
  },
  {
    id: 'toggle', chip: 'TOGGLE', title: 'Toggle: one press, one flip', par: 5,
    brief:
      'Make a push-button switch. Every time IN switches on, Q flips: off becomes on, on becomes off. ' +
      'Holding IN down must not keep flipping it, and letting go changes nothing. Use the scope to watch Q against IN.',
    hints: [
      'You already know how to find the moment IN switches on: that was PULSE.',
      'Q needs to know what it was a moment ago, so feed Q back through a DELAY. A DELAY in a loop is allowed.',
      'XOR flips a signal when the other input is on. Q = XOR( pulse, DELAY(Q) ). With the pulse built from DELAY, NOT and AND, that is five parts.',
    ],
    inputs: ['IN'], outputs: ['Q'], reference: toggleRef(),
    sequence: bits('0011100011011100101101110000').map((b) => [b]),
  },
  {
    id: 'steady', chip: 'STEADY', title: 'Steady: ignore blips', par: 4,
    brief:
      'A noisy sensor flickers on for a tick or two by accident. Make Q turn on only once IN has been on for three ticks in a row, ' +
      'and turn off again as soon as IN does. Use the scope to line Q up against IN.',
    hints: [
      'Q must be on now, one tick ago and two ticks ago. “A tick ago” is a DELAY.',
      'Chain two DELAYs: the second one remembers what the first remembered, so it is two ticks ago.',
      'AND( IN, DELAY(IN), DELAY(DELAY(IN)) ). Three inputs means two ANDs, so four parts with the DELAYs.',
    ],
    inputs: ['IN'], outputs: ['Q'], reference: steadyRef(),
    sequence: bits('0100110111100110101111011100').map((b) => [b]),
  },
  {
    id: 'hold', chip: 'HOLD', title: 'Hold: stay on a little longer', par: 4,
    brief:
      'A short pulse is easy to miss. Make Q stretch it: Q is on while IN is on, and stays on for two more ticks after IN goes off. ' +
      'Another pulse during that time starts the count again.',
    hints: [
      'This is the mirror of STEADY: Q is on if IN is on now or was on one tick ago or two ticks ago.',
      'Chain two DELAYs for the two earlier ticks, as in STEADY.',
      'OR( IN, DELAY(IN), DELAY(DELAY(IN)) ). Three inputs means two ORs, so four parts.',
    ],
    inputs: ['IN'], outputs: ['Q'], reference: holdRef(),
    sequence: bits('0100000110000010100000011000').map((b) => [b]),
  },
  {
    id: 'alarm', chip: 'ALARM', title: 'Alarm: reset wins', par: 3,
    brief:
      'A LATCH remembers: S turns Q on, R turns it off. But when S and R are on together it just holds, and an alarm should never ' +
      'stay stuck on because the trip wire and the reset button were pressed at once. Make a chip where R always wins: ' +
      'S turns Q on unless R is on, and R turns it off.',
    hints: [
      'The LATCH part already remembers. You only need to deal with S and R being on together.',
      'Stop S from getting through when R is on: S AND NOT R.',
      'NOT(R) into an AND with S, then the AND into the LATCH’s S input, with R wired straight to its R input. Q is the LATCH’s first output.',
    ],
    inputs: ['S', 'R'], outputs: ['Q'], reference: alarmRef(),
    sequence: ['00', '10', '00', '00', '01', '00', '11', '00', '10', '11', '11', '00', '01', '10', '00', '10', '10', '01'].map(bits),
  },
  {
    id: 'first', chip: 'FIRST', title: 'First: priority', par: 8,
    brief:
      'A robot follows rules like “turn right if you can, else go straight, else turn left”. That is a priority choice. ' +
      'E switches the chip on. Output 1 is on when A is on. Output 2 is on when B is on and A is not. ' +
      'Output 3 is on when C is on and neither A nor B is. All three are off when E is off.',
    hints: [
      'Each output is its own request AND the enable AND “nothing more important is asking”.',
      'Output 1 is E AND A. Output 2 is E AND B AND NOT A. Share partial results with more than one output if you like.',
      'Output 3 needs NOT(A OR B). Build that once with an OR and a NOT, then AND it with E AND C.',
    ],
    inputs: ['E', 'A', 'B', 'C'], outputs: ['1', '2', '3'], reference: firstRef(), sequence: allRows(4),
  },
  {
    id: 'counter', chip: 'COUNTER', title: 'Counter: count the gaps', par: 11,
    brief:
      'Count how many times IN turns off (a gap in a wall) while EN is on. Output 1 turns on at the first gap, ' +
      'output 2 at the second, and output 3 at the third, and each stays on. You can use your own PULSE chip if you built it.',
    hints: [
      'A gap is IN turning off: NOT(IN) AND DELAY(IN) is on for just that tick. Only count it while EN is on.',
      'Each count is a LATCH, because a latch remembers. The first latch is set by the gap pulse.',
      'Set latch 2 with: pulse AND (latch 1 was already on a tick ago, so DELAY of latch 1). Without the DELAY, one pulse would set both latches. Latch 3 works the same way from latch 2.',
    ],
    inputs: ['IN', 'EN'], outputs: ['1', '2', '3'], reference: counterRef(),
    sequence: [
      '10', '00', '10', '00', // gaps while EN is off don't count
      '11', '01', '11', '11', '01', '11', '01', '11', '11', '01', '11', '01',
    ].map(bits),
  },
  {
    id: 'which', chip: 'WHICH WAY', title: 'Which way? the right-hand rule', par: 10,
    brief:
      'You are the chip for one direction, say east. The robot goes east if east is open and the right-hand rule says so: ' +
      'turn right if you can, else straight, else left, else back. HD: it was already heading this way. HL, HR, HB: it was heading ' +
      'to the left of, to the right of, or behind this direction. BD, BR, BB, BL: a wall ahead, to the right, behind, to the left. ' +
      'GO is on when the robot should move this way. Walls are what the BUMP sensors report.',
    hints: [
      'GO needs “not blocked ahead” (NOT BD), AND one of four reasons to go this way.',
      'Reason 1: it was heading left of this way, so this way is a right turn (HL). Reason 2: it is going straight (HD) and the right is blocked (BR).',
      'Reason 3: it was heading right of this way, so this way is a left turn: HR AND BB AND BR. Reason 4: it was heading behind, so this is turning back: HB AND BB AND BR AND BL. OR all four reasons, then AND with NOT BD.',
    ],
    inputs: ['HD', 'HL', 'HR', 'HB', 'BD', 'BR', 'BB', 'BL'], outputs: ['GO'], reference: whichRef(), sequence: whichRows(),
  },
  {
    id: 'right-hand', chip: 'RIGHT HAND', title: 'Right hand: add memory', par: 2,
    brief:
      'Now give WHICH WAY a memory. The chip remembers its own last thrust: HD is just DELAY of its own GO. ' +
      'Inputs A, B, C say the robot was heading left of, right of, or behind this direction (from the other three chips), and D, E, F, G are the ' +
      'bump sensors ahead, right, behind and left. Output 1 is GO. Output 2 is the memory, which the other chips use as their A, B or C. ' +
      'This is the chip the Labyrinth needs, four times.',
    hints: [
      'You already built the hard part. If you made the WHICH WAY chip, drag it in and use it.',
      'WHICH WAY’s HD input comes from a DELAY of its own GO output. The DELAY also drives output 2.',
      'A, B, C go to HL, HR, HB. D, E, F, G go to BD, BR, BB, BL. GO goes to output 1, and to the DELAY.',
    ],
    inputs: ['A', 'B', 'C', 'D', 'E', 'F', 'G'], outputs: ['1', '2'], reference: rightHandRef(), sequence: rightHandSequence(),
  },
];

export const chipIdFor = (lesson: Lesson) => `ws-${lesson.id}`;
