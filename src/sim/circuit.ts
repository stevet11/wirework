// Circuit model and evaluator. Pure logic, no DOM.

export type Dir = 'N' | 'E' | 'S' | 'W';
export const DIRS: readonly Dir[] = ['N', 'E', 'S', 'W'];

export type PartKind = 'battery' | 'not' | 'and' | 'or' | 'xor' | 'latch' | 'delay' | 'clock' | 'switch';
export type PortKind =
  | 'bumpN' | 'bumpE' | 'bumpS' | 'bumpW' | 'floor'
  | 'thrN' | 'thrE' | 'thrS' | 'thrW';
/** Stand-ins for a chip's own pins, only present while a chip is being edited. */
export type EdgePinKind = 'pinIn' | 'pinOut';
export type Kind = PartKind | PortKind | EdgePinKind | 'chip';

export interface KindDef {
  label: string;
  inputs: readonly string[];
  outputs: readonly string[];
  desc: string;
  fixed?: boolean;
}

export const KINDS: Record<Kind, KindDef> = {
  battery: { label: 'POWER', inputs: [], outputs: ['+'], desc: 'Always on.' },
  not: { label: 'NOT', inputs: ['A'], outputs: ['Q'], desc: 'On when its input is off.' },
  and: { label: 'AND', inputs: ['A', 'B'], outputs: ['Q'], desc: 'On when both inputs are on.' },
  or: { label: 'OR', inputs: ['A', 'B'], outputs: ['Q'], desc: 'On when either input is on.' },
  xor: { label: 'XOR', inputs: ['A', 'B'], outputs: ['Q'], desc: 'On when exactly one input is on.' },
  latch: {
    label: 'LATCH', inputs: ['S', 'R'], outputs: ['Q', 'Q̄'],
    desc: 'Memory. S turns Q on, R turns it off; otherwise it holds.',
  },
  delay: { label: 'DELAY', inputs: ['D'], outputs: ['Q'], desc: 'Outputs what its input was on the previous tick.' },
  clock: { label: 'CLOCK', inputs: [], outputs: ['Q'], desc: 'Blinks: on for 2 ticks, off for 2.' },
  switch: { label: 'SWITCH', inputs: [], outputs: ['Q'], desc: 'Click it to flip by hand.' },

  bumpN: { label: 'BUMP N', inputs: [], outputs: ['•'], desc: 'On when a wall is north.', fixed: true },
  bumpE: { label: 'BUMP E', inputs: [], outputs: ['•'], desc: 'On when a wall is east.', fixed: true },
  bumpS: { label: 'BUMP S', inputs: [], outputs: ['•'], desc: 'On when a wall is south.', fixed: true },
  bumpW: { label: 'BUMP W', inputs: [], outputs: ['•'], desc: 'On when a wall is west.', fixed: true },
  floor: { label: 'FLOOR', inputs: [], outputs: ['•'], desc: 'On while standing on a marker.', fixed: true },
  thrN: { label: 'THRUST N', inputs: ['•'], outputs: [], desc: 'Moves the robot north.', fixed: true },
  thrE: { label: 'THRUST E', inputs: ['•'], outputs: [], desc: 'Moves the robot east.', fixed: true },
  thrS: { label: 'THRUST S', inputs: ['•'], outputs: [], desc: 'Moves the robot south.', fixed: true },
  thrW: { label: 'THRUST W', inputs: ['•'], outputs: [], desc: 'Moves the robot west.', fixed: true },

  pinIn: { label: 'IN', inputs: [], outputs: ['•'], desc: 'A chip input. Click to test it.' },
  pinOut: { label: 'OUT', inputs: ['•'], outputs: [], desc: 'A chip output.' },

  // Placeholder: a chip's real pins come from its ChipDef (see defOf).
  chip: { label: 'CHIP', inputs: [], outputs: [], desc: 'A custom chip.' },
};

export const PALETTE: readonly PartKind[] = ['battery', 'not', 'and', 'or', 'xor', 'latch', 'delay', 'clock', 'switch'];

/** Where the robot's built-in ports sit on the board, and which edge they hug. */
export const PORT_LAYOUT: Record<PortKind, { x: number; y: number; side: Dir }> = {
  bumpN: { x: 310, y: 32, side: 'N' },
  thrN: { x: 450, y: 32, side: 'N' },
  bumpS: { x: 310, y: 488, side: 'S' },
  thrS: { x: 450, y: 488, side: 'S' },
  bumpW: { x: 60, y: 190, side: 'W' },
  thrW: { x: 60, y: 270, side: 'W' },
  floor: { x: 60, y: 390, side: 'W' },
  bumpE: { x: 700, y: 190, side: 'E' },
  thrE: { x: 700, y: 270, side: 'E' },
};
/** The board starts at BOARD_MIN and grows as parts move outward, up to BOARD_MAX. */
export const BOARD_MIN = { w: 760, h: 520 };
export const BOARD_MAX = { w: 1560, h: 1040 };
export const PORT_KINDS = Object.keys(PORT_LAYOUT) as PortKind[];

export interface Comp {
  id: number;
  kind: Kind;
  x: number;
  y: number;
  on?: boolean; // switch position (or a test value on a chip input while editing)
  name?: string; // pin name, for chip pin stand-ins
  chip?: string; // ChipDef id, for kind 'chip'
}
export interface PinRef { c: number; p: number }
export interface Wire { from: PinRef; to: PinRef } // from = output pin, to = input pin
export interface Circuit { comps: Comp[]; wires: Wire[]; nextId: number }

export interface Sensors { N: boolean; E: boolean; S: boolean; W: boolean; floor: boolean }
export type Thrust = Record<Dir, boolean>;

export const isPort = (k: Kind): k is PortKind => KINDS[k].fixed === true;
export const isEdgePin = (k: Kind): k is EdgePinKind => k === 'pinIn' || k === 'pinOut';

// ---------- custom chips ----------

/**
 * A reusable sub-circuit. `ins[i]` lists the inner input pins fed by chip
 * input i; `outs[j]` is the inner output pin behind chip output j. Body
 * positions are relative to the chip's centre (used when unpacking).
 */
export interface ChipDef {
  id: string;
  name: string;
  inputs: string[];
  outputs: string[];
  body: { comps: Comp[]; wires: Wire[] };
  ins: PinRef[][];
  /** null: an output nothing is wired to (always off). */
  outs: (PinRef | null)[];
}

export type ChipLookup = (id: string) => ChipDef | undefined;

const library = new Map<string, ChipDef>();

/** Replaces the chip library the simulator and editor resolve chips from. */
export function setChips(defs: Iterable<ChipDef>): void {
  library.clear();
  for (const d of defs) library.set(d.id, d);
  flatCache.key = '';
}
export const getChip: ChipLookup = (id) => library.get(id);

const MISSING_CHIP: KindDef = { label: 'MISSING CHIP', inputs: [], outputs: [], desc: 'This chip’s definition is missing.' };

/** Pin layout and label for a component, resolving custom chips. */
export function defOf(comp: { kind: Kind; chip?: string }, lookup: ChipLookup = getChip): KindDef {
  if (comp.kind !== 'chip') return KINDS[comp.kind];
  const def = comp.chip ? lookup(comp.chip) : undefined;
  return def ? { label: def.name, inputs: def.inputs, outputs: def.outputs, desc: 'Custom chip.' } : MISSING_CHIP;
}

/** A fresh board holding only the robot's fixed ports. */
export function newCircuit(): Circuit {
  const c: Circuit = { comps: [], wires: [], nextId: 1 };
  for (const k of PORT_KINDS) c.comps.push({ id: c.nextId++, kind: k, x: PORT_LAYOUT[k].x, y: PORT_LAYOUT[k].y });
  return c;
}

/** Repairs a loaded circuit: re-pins ports to their layout, drops broken wires. */
export function normalize(c: Circuit, lookup: ChipLookup = getChip, withPorts = true): Circuit {
  const out: Circuit = { comps: [], wires: [], nextId: c.nextId };
  const seen = new Set<Kind>();
  for (const comp of c.comps) {
    if (!(comp.kind in KINDS)) continue;
    if (isPort(comp.kind)) {
      if (!withPorts || seen.has(comp.kind)) continue;
      seen.add(comp.kind);
      out.comps.push({ id: comp.id, kind: comp.kind, x: PORT_LAYOUT[comp.kind].x, y: PORT_LAYOUT[comp.kind].y });
    } else {
      // Snap to the 10-unit grid (older saves could sit off it).
      out.comps.push({ ...comp, x: Math.round(comp.x / 10) * 10, y: Math.round(comp.y / 10) * 10 });
    }
  }
  for (const k of withPorts ? PORT_KINDS : []) {
    if (!seen.has(k)) out.comps.push({ id: out.nextId++, kind: k, x: PORT_LAYOUT[k].x, y: PORT_LAYOUT[k].y });
  }
  out.nextId = Math.max(out.nextId, ...out.comps.map((x) => x.id + 1));
  const byId = new Map(out.comps.map((x) => [x.id, x]));
  const taken = new Set<string>();
  for (const w of c.wires) {
    const a = byId.get(w.from.c), b = byId.get(w.to.c);
    if (!a || !b) continue;
    if (w.from.p >= defOf(a, lookup).outputs.length || w.to.p >= defOf(b, lookup).inputs.length) continue;
    const key = pinKey(w.to);
    if (taken.has(key)) continue;
    taken.add(key);
    out.wires.push({ from: { ...w.from }, to: { ...w.to } });
  }
  return out;
}

export const pinKey = (p: PinRef) => `${p.c}:${p.p}`;

export function addChip(c: Circuit, chipId: string, x: number, y: number): Comp {
  const comp: Comp = { id: c.nextId++, kind: 'chip', chip: chipId, x, y };
  c.comps.push(comp);
  return comp;
}

export function addPart(c: Circuit, kind: PartKind, x: number, y: number): Comp {
  const comp: Comp = { id: c.nextId++, kind, x, y };
  if (kind === 'switch') comp.on = false;
  c.comps.push(comp);
  return comp;
}

/** Connects an output pin to an input pin, replacing whatever fed that input. */
export function connect(c: Circuit, from: PinRef, to: PinRef): void {
  const key = pinKey(to);
  c.wires = c.wires.filter((w) => pinKey(w.to) !== key);
  c.wires.push({ from: { ...from }, to: { ...to } });
}

export function removeComp(c: Circuit, id: number): void {
  c.comps = c.comps.filter((x) => x.id !== id);
  c.wires = c.wires.filter((w) => w.from.c !== id && w.to.c !== id);
}

export function portId(c: Circuit, kind: PortKind): number {
  const comp = c.comps.find((x) => x.kind === kind);
  if (!comp) throw new Error(`missing port ${kind}`);
  return comp.id;
}

/** Live signal state of a circuit. Outputs persist between ticks so latches remember. */
export class Runtime {
  out = new Map<number, boolean[]>();
  /** What each DELAY's input was at the end of the last committed tick. */
  delayed = new Map<number, boolean>();
  tick = 0;
  reset(): void {
    this.out.clear();
    this.delayed.clear();
    this.tick = 0;
  }
  output(c: number, p: number): boolean {
    return this.out.get(c)?.[p] ?? false;
  }
}

const MAX_SETTLE = 64;

/**
 * Propagates signals until the circuit is stable (or MAX_SETTLE passes for
 * oscillating loops). Every part updates at once from the previous pass, so
 * feedback loops behave predictably; latches only react once the rest has
 * settled. Returns the thruster states.
 *
 * DELAY parts output a fixed value for the whole settle: their input from the
 * last committed tick. Pass `commit` for a real tick so they capture their
 * inputs for the next one (previews after an edit leave them alone).
 */
export function settle(c: Circuit, rt: Runtime, sensors: Sensors, commit = false): Thrust {
  const flat = flatten(c);
  const feed = new Map<string, PinRef>();
  for (const w of flat.wires) feed.set(pinKey(w.to), w.from);

  // One simultaneous update of every part from the previous pass. In the latch phase only
  // latches move; otherwise they hold, so a latch only ever sees inputs that have settled.
  const step = (latchPhase: boolean): boolean => {
    const cur = rt.out;
    const next = new Map<number, boolean[]>();
    let changed = false;
    for (const comp of flat.comps) {
      const input = (i: number) => {
        const src = feed.get(`${comp.id}:${i}`);
        return src ? cur.get(src.c)?.[src.p] ?? false : false;
      };
      const prev = cur.get(comp.id);
      let o: boolean[];
      if (comp.kind === 'delay') o = [rt.delayed.get(comp.id) ?? false];
      else if (comp.kind === 'latch' && prev) o = latchPhase ? evaluate(comp, input, sensors, rt.tick, prev) : prev;
      else o = latchPhase && prev ? prev : evaluate(comp, input, sensors, rt.tick, prev);
      next.set(comp.id, o);
      if (!prev || prev.length !== o.length || prev.some((v, i) => v !== o[i])) changed = true;
    }
    rt.out = next;
    return changed;
  };

  // Settle the wiring with latches held, then let the latches react to the settled signals.
  // (Otherwise a stale pulse from the last tick can flicker through a gate and set a latch.)
  for (let round = 0; round < MAX_SETTLE; round++) {
    for (let pass = 0; pass < MAX_SETTLE && step(false); pass++);
    if (!step(true)) break;
  }

  // Chip instances aren't simulated directly; mirror their outputs for display.
  for (const [id, refs] of flat.chipOuts) rt.out.set(id, refs.map((r) => (r ? rt.output(r.c, r.p) : false)));

  if (commit) {
    for (const comp of flat.comps) {
      if (comp.kind !== 'delay') continue;
      const src = feed.get(`${comp.id}:0`);
      rt.delayed.set(comp.id, src ? rt.output(src.c, src.p) : false);
    }
  }

  const thrust = (k: PortKind) => {
    const port = c.comps.find((x) => x.kind === k);
    const src = port && feed.get(`${port.id}:0`);
    return src ? rt.output(src.c, src.p) : false;
  };
  return { N: thrust('thrN'), E: thrust('thrE'), S: thrust('thrS'), W: thrust('thrW') };
}

function evaluate(
  comp: Comp,
  input: (i: number) => boolean,
  s: Sensors,
  tick: number,
  prev: boolean[] | undefined,
): boolean[] {
  switch (comp.kind) {
    case 'battery': return [true];
    case 'not': return [!input(0)];
    case 'and': return [input(0) && input(1)];
    case 'or': return [input(0) || input(1)];
    case 'xor': return [input(0) !== input(1)];
    case 'latch': {
      const set = input(0), rst = input(1);
      const q = set && !rst ? true : rst && !set ? false : prev?.[0] ?? false;
      return [q, !q];
    }
    case 'delay': return [false]; // handled in settle(), which owns the stored value
    case 'clock': return [Math.floor(tick / 2) % 2 === 0];
    case 'switch': case 'pinIn': return [comp.on === true];
    case 'bumpN': return [s.N];
    case 'bumpE': return [s.E];
    case 'bumpS': return [s.S];
    case 'bumpW': return [s.W];
    case 'floor': return [s.floor];
    case 'thrN': case 'thrE': case 'thrS': case 'thrW': case 'chip': case 'pinOut': return [];
  }
}

// ---------- part counting ----------

/**
 * The player's part count, used for par: every part on the board, with each
 * chip counted as the parts inside it (recursively), so chips are no shortcut.
 * The robot's ports and a chip's own pins are free. A chip whose definition is
 * missing counts as one part.
 */
export function countParts(comps: readonly Comp[], lookup: ChipLookup = getChip, depth = 0): number {
  let n = 0;
  for (const c of comps) {
    if (isPort(c.kind) || isEdgePin(c.kind)) continue;
    const def = c.kind === 'chip' && c.chip ? lookup(c.chip) : undefined;
    n += def && depth < MAX_DEPTH ? countParts(def.body.comps, lookup, depth + 1) : 1;
  }
  return n;
}

// ---------- flattening ----------

interface Flat { comps: Comp[]; wires: Wire[]; chipOuts: Map<number, (PinRef | null)[]> }
const flatCache: { key: string; flat: Flat | null } = { key: '', flat: null };
const MAX_DEPTH = 8;
const NESTED_ID_BASE = 1_000_000;

/**
 * Expands chip instances (recursively) into plain parts. Top-level parts keep
 * their ids; parts inside chips get fresh ids, allocated in a fixed order so
 * the same circuit always flattens the same way (DELAY state depends on it).
 */
export function flatten(c: Circuit): Flat {
  if (!c.comps.some((x) => x.kind === 'chip')) return { comps: c.comps, wires: c.wires, chipOuts: new Map() };
  const key = JSON.stringify([c.comps, c.wires]);
  if (flatCache.key === key && flatCache.flat) return flatCache.flat;

  const out: Flat = { comps: [], wires: [], chipOuts: new Map() };
  let nextId = NESTED_ID_BASE;
  const top = expand(c.comps, c.wires, (id) => id, 0);
  for (const comp of c.comps) {
    if (comp.kind !== 'chip') continue;
    const n = defOf(comp).outputs.length;
    out.chipOuts.set(comp.id, Array.from({ length: n }, (_, j) => top.outPin(comp.id, j)));
  }
  flatCache.key = key;
  flatCache.flat = out;
  return out;

  interface Resolver { inPins(id: number, p: number): PinRef[]; outPin(id: number, p: number): PinRef | null }

  function expand(comps: Comp[], wires: Wire[], idOf: (id: number) => number, depth: number): Resolver {
    const prim = new Map<number, number>(); // local id -> flat id
    const chips = new Map<number, { def: ChipDef; inner: Resolver }>();
    for (const comp of comps) {
      if (comp.kind === 'chip') {
        const def = comp.chip ? getChip(comp.chip) : undefined;
        if (!def || depth >= MAX_DEPTH) continue;
        const local = new Map<number, number>();
        const inner = expand(def.body.comps, def.body.wires, (id) => {
          if (!local.has(id)) local.set(id, nextId++);
          return local.get(id)!;
        }, depth + 1);
        chips.set(comp.id, { def, inner });
      } else {
        const id = idOf(comp.id);
        prim.set(comp.id, id);
        out.comps.push(id === comp.id ? comp : { ...comp, id });
      }
    }
    const r: Resolver = {
      inPins(id, p) {
        if (prim.has(id)) return [{ c: prim.get(id)!, p }];
        const ch = chips.get(id);
        return ch ? (ch.def.ins[p] ?? []).flatMap((ref) => ch.inner.inPins(ref.c, ref.p)) : [];
      },
      outPin(id, p) {
        if (prim.has(id)) return { c: prim.get(id)!, p };
        const ch = chips.get(id);
        const ref = ch?.def.outs[p];
        return ch && ref ? ch.inner.outPin(ref.c, ref.p) : null;
      },
    };
    for (const w of wires) {
      const src = r.outPin(w.from.c, w.from.p);
      if (!src) continue;
      for (const dst of r.inPins(w.to.c, w.to.p)) out.wires.push({ from: src, to: dst });
    }
    return r;
  }
}
