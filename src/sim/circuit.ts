// Circuit model and evaluator. Pure logic, no DOM.

export type Dir = 'N' | 'E' | 'S' | 'W';
export const DIRS: readonly Dir[] = ['N', 'E', 'S', 'W'];

export type PartKind = 'battery' | 'not' | 'and' | 'or' | 'xor' | 'latch' | 'delay' | 'clock' | 'switch';
export type PortKind =
  | 'bumpN' | 'bumpE' | 'bumpS' | 'bumpW' | 'floor'
  | 'thrN' | 'thrE' | 'thrS' | 'thrW';
export type Kind = PartKind | PortKind;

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
export const PORT_KINDS = Object.keys(PORT_LAYOUT) as PortKind[];

export interface Comp {
  id: number;
  kind: Kind;
  x: number;
  y: number;
  on?: boolean; // switch position
}
export interface PinRef { c: number; p: number }
export interface Wire { from: PinRef; to: PinRef } // from = output pin, to = input pin
export interface Circuit { comps: Comp[]; wires: Wire[]; nextId: number }

export interface Sensors { N: boolean; E: boolean; S: boolean; W: boolean; floor: boolean }
export type Thrust = Record<Dir, boolean>;

export const isPort = (k: Kind): k is PortKind => KINDS[k].fixed === true;

/** A fresh board holding only the robot's fixed ports. */
export function newCircuit(): Circuit {
  const c: Circuit = { comps: [], wires: [], nextId: 1 };
  for (const k of PORT_KINDS) c.comps.push({ id: c.nextId++, kind: k, x: PORT_LAYOUT[k].x, y: PORT_LAYOUT[k].y });
  return c;
}

/** Repairs a loaded circuit: re-pins ports to their layout, drops broken wires. */
export function normalize(c: Circuit): Circuit {
  const out: Circuit = { comps: [], wires: [], nextId: c.nextId };
  const seen = new Set<Kind>();
  for (const comp of c.comps) {
    if (!(comp.kind in KINDS)) continue;
    if (isPort(comp.kind)) {
      if (seen.has(comp.kind)) continue;
      seen.add(comp.kind);
      out.comps.push({ id: comp.id, kind: comp.kind, x: PORT_LAYOUT[comp.kind].x, y: PORT_LAYOUT[comp.kind].y });
    } else {
      // Snap to the 10-unit grid (older saves could sit off it).
      out.comps.push({ ...comp, x: Math.round(comp.x / 10) * 10, y: Math.round(comp.y / 10) * 10 });
    }
  }
  for (const k of PORT_KINDS) {
    if (!seen.has(k)) out.comps.push({ id: out.nextId++, kind: k, x: PORT_LAYOUT[k].x, y: PORT_LAYOUT[k].y });
  }
  out.nextId = Math.max(out.nextId, ...out.comps.map((x) => x.id + 1));
  const byId = new Map(out.comps.map((x) => [x.id, x]));
  const taken = new Set<string>();
  for (const w of c.wires) {
    const a = byId.get(w.from.c), b = byId.get(w.to.c);
    if (!a || !b) continue;
    if (w.from.p >= KINDS[a.kind].outputs.length || w.to.p >= KINDS[b.kind].inputs.length) continue;
    const key = pinKey(w.to);
    if (taken.has(key)) continue;
    taken.add(key);
    out.wires.push({ from: { ...w.from }, to: { ...w.to } });
  }
  return out;
}

export const pinKey = (p: PinRef) => `${p.c}:${p.p}`;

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
 * feedback loops behave predictably. Returns the thruster states.
 *
 * DELAY parts output a fixed value for the whole settle: their input from the
 * last committed tick. Pass `commit` for a real tick so they capture their
 * inputs for the next one (previews after an edit leave them alone).
 */
export function settle(c: Circuit, rt: Runtime, sensors: Sensors, commit = false): Thrust {
  const feed = new Map<string, PinRef>();
  for (const w of c.wires) feed.set(pinKey(w.to), w.from);

  for (let pass = 0; pass < MAX_SETTLE; pass++) {
    const cur = rt.out;
    const next = new Map<number, boolean[]>();
    let changed = false;
    for (const comp of c.comps) {
      const input = (i: number) => {
        const src = feed.get(`${comp.id}:${i}`);
        return src ? cur.get(src.c)?.[src.p] ?? false : false;
      };
      const prev = cur.get(comp.id);
      const o = comp.kind === 'delay'
        ? [rt.delayed.get(comp.id) ?? false]
        : evaluate(comp, input, sensors, rt.tick, prev);
      next.set(comp.id, o);
      if (!prev || prev.length !== o.length || prev.some((v, i) => v !== o[i])) changed = true;
    }
    rt.out = next;
    if (!changed) break;
  }

  if (commit) {
    for (const comp of c.comps) {
      if (comp.kind !== 'delay') continue;
      const src = feed.get(`${comp.id}:0`);
      rt.delayed.set(comp.id, src ? rt.output(src.c, src.p) : false);
    }
  }

  const thrust = (k: PortKind) => {
    const src = feed.get(`${portId(c, k)}:0`);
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
    case 'switch': return [comp.on === true];
    case 'bumpN': return [s.N];
    case 'bumpE': return [s.E];
    case 'bumpS': return [s.S];
    case 'bumpW': return [s.W];
    case 'floor': return [s.floor];
    case 'thrN': case 'thrE': case 'thrS': case 'thrW': return [];
  }
}
