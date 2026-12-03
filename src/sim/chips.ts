// Editing operations for custom chips and multi-part selections. Pure, no DOM.
import {
  defOf, getChip, isPort, KINDS, pinKey,
  type ChipDef, type ChipLookup, type Circuit, type Comp, type PinRef, type Wire,
} from './circuit';

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export const MAX_CHIP_PINS = 12;

export type MakeChipResult = { ok: true; def: ChipDef; instance: Comp } | { ok: false; error: string };

/** What a chip made from `ids` would look like, without changing anything. */
export function chipShape(c: Circuit, ids: Iterable<number>): { inputs: number; outputs: number; parts: number } {
  const g = groupBoundary(c, selectable(c, ids));
  return { inputs: g.incoming.length, outputs: g.outgoing.length, parts: g.sel.size };
}

/**
 * Replaces the selected parts with a single chip. Inputs and outputs come from
 * the wires crossing the selection's edge: each outside source feeding in
 * becomes an input, and each inside output feeding out becomes an output.
 */
export function makeChip(c: Circuit, ids: Iterable<number>, name: string, chipId: string): MakeChipResult {
  const sel = selectable(c, ids);
  if (!sel.size) return { ok: false, error: 'Select some parts first.' };
  const { incoming, outgoing, inner } = groupBoundary(c, sel);
  if (!outgoing.length) return { ok: false, error: 'Wire at least one output from the selection to something outside it.' };
  if (incoming.length > MAX_CHIP_PINS || outgoing.length > MAX_CHIP_PINS) {
    return { ok: false, error: `A chip can have at most ${MAX_CHIP_PINS} inputs and ${MAX_CHIP_PINS} outputs.` };
  }

  const comps = c.comps.filter((x) => sel.has(x.id));
  const cx = Math.round(avg(comps.map((x) => x.x)) / 10) * 10;
  const cy = Math.round(avg(comps.map((x) => x.y)) / 10) * 10;
  const def: ChipDef = {
    id: chipId,
    name,
    inputs: incoming.map((_, i) => LETTERS[i]),
    outputs: outgoing.map((_, j) => String(j + 1)),
    body: {
      comps: comps.map((x) => ({ ...x, x: x.x - cx, y: x.y - cy })),
      wires: inner.map(cloneWire),
    },
    ins: incoming.map((g) => g.targets.map((t) => ({ ...t }))),
    outs: outgoing.map((g) => ({ ...g.from })),
  };

  const instance: Comp = { id: c.nextId++, kind: 'chip', chip: def.id, x: cx, y: cy };
  const wires = c.wires.filter((w) => !sel.has(w.from.c) && !sel.has(w.to.c));
  incoming.forEach((g, i) => wires.push({ from: { ...g.from }, to: { c: instance.id, p: i } }));
  outgoing.forEach((g, j) => g.targets.forEach((t) => wires.push({ from: { c: instance.id, p: j }, to: { ...t } })));
  c.comps = [...c.comps.filter((x) => !sel.has(x.id)), instance];
  c.wires = wires;
  return { ok: true, def, instance };
}

/** Turns a chip instance back into its parts, rewired in place. Returns the new part ids. */
export function unpackChip(c: Circuit, instanceId: number, lookup: ChipLookup = getChip): number[] {
  const inst = c.comps.find((x) => x.id === instanceId && x.kind === 'chip');
  const def = inst?.chip ? lookup(inst.chip) : undefined;
  if (!inst || !def) return [];
  const idMap = new Map<number, number>();
  const added = def.body.comps.map((x) => {
    const id = c.nextId++;
    idMap.set(x.id, id);
    return { ...x, id, x: inst.x + x.x, y: inst.y + x.y };
  });
  const map = (r: PinRef) => ({ c: idMap.get(r.c)!, p: r.p });
  const wires = c.wires.filter((w) => w.from.c !== inst.id && w.to.c !== inst.id);
  wires.push(...def.body.wires.map((w) => ({ from: map(w.from), to: map(w.to) })));
  for (const w of c.wires) {
    if (w.to.c === inst.id) for (const t of def.ins[w.to.p] ?? []) wires.push({ from: { ...w.from }, to: map(t) });
    if (w.from.c === inst.id && def.outs[w.from.p]) wires.push({ from: map(def.outs[w.from.p]), to: { ...w.to } });
  }
  c.comps = [...c.comps.filter((x) => x.id !== inst.id), ...added];
  c.wires = wires;
  return added.map((x) => x.id);
}

/** Copies the selected parts (and the wires between them), offset. Returns the new ids. */
export function duplicate(c: Circuit, ids: Iterable<number>, dx = 40, dy = 40): number[] {
  const sel = selectable(c, ids);
  const idMap = new Map<number, number>();
  const copies = c.comps.filter((x) => sel.has(x.id)).map((x) => {
    const id = c.nextId++;
    idMap.set(x.id, id);
    return { ...x, id, x: x.x + dx, y: x.y + dy };
  });
  const wires = c.wires
    .filter((w) => sel.has(w.from.c) && sel.has(w.to.c))
    .map((w) => ({ from: { c: idMap.get(w.from.c)!, p: w.from.p }, to: { c: idMap.get(w.to.c)!, p: w.to.p } }));
  c.comps.push(...copies);
  c.wires.push(...wires);
  return copies.map((x) => x.id);
}

/** Every chip id a circuit depends on, including chips nested inside chips. */
export function usedChips(comps: Comp[], lookup: ChipLookup = getChip, into = new Set<string>()): Set<string> {
  for (const x of comps) {
    if (x.kind !== 'chip' || !x.chip || into.has(x.chip)) continue;
    into.add(x.chip);
    const def = lookup(x.chip);
    if (def) usedChips(def.body.comps, lookup, into);
  }
  return into;
}

/** Validates an untrusted chip definition. Returns a clean copy or throws a message. */
export function checkChipDef(raw: unknown, lookup: ChipLookup): ChipDef {
  const bad = (why: string) => new Error(`Chip data is damaged (${why}).`);
  if (!isObj(raw)) throw bad('not an object');
  const id = typeof raw.id === 'string' && /^[\w-]{1,64}$/.test(raw.id) ? raw.id : null;
  if (!id) throw bad('id');
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 24) || 'Chip' : 'Chip';
  const strs = (v: unknown, max: number) => {
    if (!Array.isArray(v) || v.length > max || v.some((s) => typeof s !== 'string')) throw bad('pins');
    return (v as string[]).map((s) => s.slice(0, 4));
  };
  const inputs = strs(raw.inputs, MAX_CHIP_PINS), outputs = strs(raw.outputs, MAX_CHIP_PINS);
  const body = raw.body;
  if (!isObj(body) || !Array.isArray(body.comps) || !Array.isArray(body.wires)) throw bad('body');
  if (body.comps.length > 200 || body.wires.length > 600) throw bad('too large');
  const int = (v: unknown) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0 || n > 1e6) throw bad('number');
    return n;
  };
  const comps: Comp[] = body.comps.map((x: unknown) => {
    if (!isObj(x) || typeof x.kind !== 'string' || !(x.kind in KINDS) || isPort(x.kind as Comp['kind'])) throw bad('part');
    const comp: Comp = { id: int(x.id), kind: x.kind as Comp['kind'], x: clampNum(x.x), y: clampNum(x.y) };
    if (x.on === true) comp.on = true;
    if (comp.kind === 'chip') {
      if (typeof x.chip !== 'string' || x.chip === id) throw bad('nested chip');
      comp.chip = x.chip;
    }
    return comp;
  });
  const byId = new Map(comps.map((x) => [x.id, x]));
  if (byId.size !== comps.length) throw bad('duplicate ids');
  const pinOk = (r: unknown, io: 'in' | 'out'): PinRef => {
    if (!isObj(r)) throw bad('pin');
    const ref = { c: int(r.c), p: int(r.p) };
    const comp = byId.get(ref.c);
    if (!comp) throw bad('pin target');
    const d = defOf(comp, lookup);
    if (ref.p >= (io === 'in' ? d.inputs.length : d.outputs.length)) throw bad('pin index');
    return ref;
  };
  const wires: Wire[] = body.wires.map((w: unknown) => {
    if (!isObj(w)) throw bad('wire');
    return { from: pinOk(w.from, 'out'), to: pinOk(w.to, 'in') };
  });
  if (!Array.isArray(raw.ins) || raw.ins.length !== inputs.length) throw bad('inputs');
  const ins = raw.ins.map((g: unknown) => {
    if (!Array.isArray(g)) throw bad('inputs');
    return g.map((r) => pinOk(r, 'in'));
  });
  if (!Array.isArray(raw.outs) || raw.outs.length !== outputs.length) throw bad('outputs');
  const outs = raw.outs.map((r: unknown) => pinOk(r, 'out'));
  return { id, name, inputs, outputs, body: { comps, wires }, ins, outs };
}

// ---------- helpers ----------

function selectable(c: Circuit, ids: Iterable<number>): Set<number> {
  const want = new Set(ids);
  return new Set(c.comps.filter((x) => want.has(x.id) && !isPort(x.kind)).map((x) => x.id));
}

interface Group { from: PinRef; targets: PinRef[] }

function groupBoundary(c: Circuit, sel: Set<number>) {
  const byId = new Map(c.comps.map((x) => [x.id, x]));
  const inc = new Map<string, Group>(), outg = new Map<string, Group>();
  const inner: Wire[] = [];
  for (const w of c.wires) {
    const a = sel.has(w.from.c), b = sel.has(w.to.c);
    if (a && b) inner.push(w);
    else if (!a && b) add(inc, w);
    else if (a && !b) add(outg, w);
  }
  // Order pins top-to-bottom by where they meet the selection, so the chip's pins read naturally.
  const yOf = (r: PinRef) => (byId.get(r.c)?.y ?? 0) * 100 + r.p;
  const incoming = [...inc.values()].sort((g, h) => Math.min(...g.targets.map(yOf)) - Math.min(...h.targets.map(yOf)));
  const outgoing = [...outg.values()].sort((g, h) => yOf(g.from) - yOf(h.from));
  return { sel, incoming, outgoing, inner };

  function add(m: Map<string, Group>, w: Wire) {
    const k = pinKey(w.from);
    if (!m.has(k)) m.set(k, { from: { ...w.from }, targets: [] });
    m.get(k)!.targets.push({ ...w.to });
  }
}

const cloneWire = (w: Wire): Wire => ({ from: { ...w.from }, to: { ...w.to } });
const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const clampNum = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(-1000, Math.min(1000, n)) : 0;
};
