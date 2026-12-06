// Editing operations for custom chips and multi-part selections. Pure, no DOM.
import {
  countParts, defOf, getChip, isEdgePin, isPort, KINDS, pinKey,
  type ChipDef, type ChipLookup, type Circuit, type Comp, type PinRef, type Wire,
} from './circuit';

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export const MAX_CHIP_PINS = 12;
export const MAX_PIN_NAME = 4;

const cleanPin = (s: string | undefined) => (s ?? '').trim().toUpperCase().slice(0, MAX_PIN_NAME);

export type MakeChipResult = { ok: true; def: ChipDef; instance: Comp } | { ok: false; error: string };

/** What a chip made from `ids` would look like, without changing anything. */
export function chipShape(c: Circuit, ids: Iterable<number>): ChipShape {
  const g = groupBoundary(c, selectable(c, ids));
  const byId = new Map(c.comps.map((x) => [x.id, x]));
  const describe = (r: PinRef, io: 'in' | 'out') => {
    const comp = byId.get(r.c);
    if (!comp) return '?';
    if (comp.kind === 'pinIn') return `chip input ${comp.name ?? ''}`.trim();
    const d = defOf(comp);
    return `${d.label} ${(io === 'in' ? d.inputs : d.outputs)[r.p] ?? ''}`.trim();
  };
  return {
    inputs: g.incoming.length,
    outputs: g.outgoing.length,
    parts: countParts(c.comps.filter((x) => g.sel.has(x.id))),
    // Where each future chip pin sits on the board: inside pins, ordered like the chip's pins.
    inputPins: g.incoming.map((x) => x.targets[0]),
    outputPins: g.outgoing.map((x) => x.from),
    inputInfo: g.incoming.map((x) => `${x.from && byId.get(x.from.c)?.kind === 'pinIn' ? 'from' : 'fed by'} ${describe(x.from, 'out')}`),
    outputInfo: g.outgoing.map((x) => `from ${describe(x.from, 'out')}`),
  };
}

export interface ChipShape {
  inputs: number; outputs: number; parts: number;
  inputPins: PinRef[]; outputPins: PinRef[];
  inputInfo: string[]; outputInfo: string[];
}

/**
 * Replaces the selected parts with a single chip. Inputs and outputs come from
 * the wires crossing the selection's edge: each outside source feeding in
 * becomes an input, and each inside output feeding out becomes an output.
 */
export function makeChip(
  c: Circuit, ids: Iterable<number>, name: string, chipId: string,
  pinNames: { inputs?: string[]; outputs?: string[] } = {},
): MakeChipResult {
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
    inputs: incoming.map((_, i) => cleanPin(pinNames.inputs?.[i]) || LETTERS[i]),
    outputs: outgoing.map((_, j) => cleanPin(pinNames.outputs?.[j]) || String(j + 1)),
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
    const src = w.from.c === inst.id ? def.outs[w.from.p] : null;
    if (src) wires.push({ from: map(src), to: { ...w.to } });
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
    if (!isObj(x) || typeof x.kind !== 'string' || !(x.kind in KINDS) || isPort(x.kind as Comp['kind']) || isEdgePin(x.kind as Comp['kind'])) throw bad('part');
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
  const outs = raw.outs.map((r: unknown) => (r === null ? null : pinOk(r, 'out')));
  return { id, name, inputs, outputs, body: { comps, wires }, ins, outs };
}

// ---------- helpers ----------

function selectable(c: Circuit, ids: Iterable<number>): Set<number> {
  const want = new Set(ids);
  return new Set(c.comps.filter((x) => want.has(x.id) && !isPort(x.kind) && !isEdgePin(x.kind)).map((x) => x.id));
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

// ---------- editing a chip's insides ----------
// A chip is edited as a small board: its own pins appear as IN parts on the left
// edge and OUT parts on the right, with the circuit between them.

export const EDIT_CENTER = { x: 380, y: 260 };
export const EDIT_PIN_X = { pinIn: 60, pinOut: 700 };
export const EDIT_PIN_Y = { min: 70, max: 450, step: 30 };

const inLetter = (i: number) => LETTERS[i] ?? `I${i + 1}`;
const outNumber = (i: number) => String(i + 1);

/** The first default name (A, B, … or 1, 2, …) no pin of this kind is using yet. */
export function nextPinName(c: Circuit, kind: 'pinIn' | 'pinOut'): string {
  const used = new Set(c.comps.filter((x) => x.kind === kind).map((x) => x.name));
  for (let i = 0; i < 99; i++) {
    const n = kind === 'pinIn' ? inLetter(i) : outNumber(i);
    if (!used.has(n)) return n;
  }
  return '?';
}

/** A free spot along an edge for a new pin: below the lowest one, or the first gap. */
export function freePinY(c: Circuit, kind: 'pinIn' | 'pinOut'): number {
  const ys = c.comps.filter((x) => x.kind === kind).map((x) => x.y);
  for (let y = EDIT_PIN_Y.min; y <= EDIT_PIN_Y.max; y += EDIT_PIN_Y.step) {
    if (ys.every((o) => Math.abs(o - y) >= EDIT_PIN_Y.step)) return y;
  }
  return EDIT_PIN_Y.max;
}

/** Pin comps of one kind, top to bottom: the order of the chip's pins. */
export function pinOrder(c: Circuit, kind: 'pinIn' | 'pinOut'): Comp[] {
  return c.comps.filter((x) => x.kind === kind).sort((a, b) => a.y - b.y || a.id - b.id);
}

/** Builds the editable board for a chip. Each pin remembers its old index in `orig`. */
export function toEditBoard(def: ChipDef): { circuit: Circuit; orig: Map<number, number> } {
  const xs = def.body.comps.map((x) => x.x), ys = def.body.comps.map((x) => x.y);
  const mid = (v: number[]) => (v.length ? (Math.min(...v) + Math.max(...v)) / 2 : 0);
  const sx = Math.round((EDIT_CENTER.x - mid(xs)) / 10) * 10, sy = Math.round((EDIT_CENTER.y - mid(ys)) / 10) * 10;
  const c: Circuit = {
    comps: def.body.comps.map((x) => ({ ...x, x: x.x + sx, y: x.y + sy })),
    wires: def.body.wires.map(cloneWire),
    nextId: Math.max(1, ...def.body.comps.map((x) => x.id + 1)),
  };
  const orig = new Map<number, number>(); // pin comp id -> old pin index (inputs and outputs tracked separately by kind)
  const spread = (n: number, i: number) => {
    const step = n > 9 ? EDIT_PIN_Y.step : 40;
    return Math.round((EDIT_CENTER.y + (i - (n - 1) / 2) * step) / 10) * 10;
  };
  def.inputs.forEach((name, i) => {
    const comp: Comp = { id: c.nextId++, kind: 'pinIn', x: EDIT_PIN_X.pinIn, y: spread(def.inputs.length, i), name };
    c.comps.push(comp);
    orig.set(comp.id, i);
    for (const t of def.ins[i] ?? []) c.wires.push({ from: { c: comp.id, p: 0 }, to: { ...t } });
  });
  def.outputs.forEach((name, j) => {
    const comp: Comp = { id: c.nextId++, kind: 'pinOut', x: EDIT_PIN_X.pinOut, y: spread(def.outputs.length, j), name };
    c.comps.push(comp);
    orig.set(comp.id, j);
    const src = def.outs[j];
    if (src) c.wires.push({ from: { ...src }, to: { c: comp.id, p: 0 } });
  });
  return { circuit: c, orig };
}

export type FromBoardResult =
  | { ok: true; def: ChipDef; inMap: Map<number, number>; outMap: Map<number, number> }
  | { ok: false; error: string };

/**
 * Turns an edited board back into a chip definition. `inMap`/`outMap` say where
 * each old pin index went (missing = the pin was deleted), so wires to existing
 * instances of the chip can follow their pins.
 */
export function fromEditBoard(c: Circuit, base: ChipDef, orig: Map<number, number>, name: string): FromBoardResult {
  const pinsIn = pinOrder(c, 'pinIn'), pinsOut = pinOrder(c, 'pinOut');
  if (pinsIn.length > MAX_CHIP_PINS || pinsOut.length > MAX_CHIP_PINS) {
    return { ok: false, error: `A chip can have at most ${MAX_CHIP_PINS} inputs and ${MAX_CHIP_PINS} outputs.` };
  }
  if (!pinsOut.length) return { ok: false, error: 'Add at least one output (OUT) to the chip.' };
  const body = c.comps.filter((x) => !isEdgePin(x.kind) && !isPort(x.kind));
  const inBody = new Set(body.map((x) => x.id));
  const inPinIds = new Set(pinsIn.map((x) => x.id)), outPinIds = new Set(pinsOut.map((x) => x.id));
  if (c.wires.some((w) => inPinIds.has(w.from.c) && outPinIds.has(w.to.c))) {
    return { ok: false, error: 'An input can’t be wired straight to an output. Put a part between them.' };
  }
  const label = (comp: Comp, fallback: string) => cleanPin(comp.name) || fallback;
  const def: ChipDef = {
    id: base.id,
    name: name.trim().replace(/\s+/g, ' ').slice(0, 24).toUpperCase() || base.name,
    inputs: pinsIn.map((x, i) => label(x, inLetter(i))),
    outputs: pinsOut.map((x, j) => label(x, outNumber(j))),
    body: {
      comps: body.map((x) => ({ ...x, x: x.x - EDIT_CENTER.x, y: x.y - EDIT_CENTER.y })),
      wires: c.wires.filter((w) => inBody.has(w.from.c) && inBody.has(w.to.c)).map(cloneWire),
    },
    ins: pinsIn.map((pin) => c.wires.filter((w) => w.from.c === pin.id && inBody.has(w.to.c)).map((w) => ({ ...w.to }))),
    outs: pinsOut.map((pin) => {
      const w = c.wires.find((x) => x.to.c === pin.id && inBody.has(x.from.c));
      return w ? { ...w.from } : null;
    }),
  };
  for (const comp of def.body.comps) delete comp.name;
  const inMap = new Map<number, number>(), outMap = new Map<number, number>();
  pinsIn.forEach((x, i) => { if (orig.has(x.id)) inMap.set(orig.get(x.id)!, i); });
  pinsOut.forEach((x, j) => { if (orig.has(x.id)) outMap.set(orig.get(x.id)!, j); });
  return { ok: true, def, inMap, outMap };
}

/**
 * Re-points every use of a chip after its pins were reordered, added or removed:
 * wires on instances in `comps`/`wires` follow `inMap`/`outMap`, and wires to a
 * deleted pin are dropped. Returns the (possibly shorter) wire list.
 */
export function remapPins(
  comps: Comp[], wires: Wire[], chipId: string,
  inMap: Map<number, number>, outMap: Map<number, number>,
): Wire[] {
  const ids = new Set(comps.filter((x) => x.kind === 'chip' && x.chip === chipId).map((x) => x.id));
  if (!ids.size) return wires;
  const out: Wire[] = [];
  for (const w of wires) {
    const to = ids.has(w.to.c) ? inMap.get(w.to.p) : w.to.p;
    const from = ids.has(w.from.c) ? outMap.get(w.from.p) : w.from.p;
    if (to === undefined || from === undefined) continue;
    out.push({ from: { c: w.from.c, p: from }, to: { c: w.to.c, p: to } });
  }
  return out;
}

/** Applies remapPins to a chip definition that contains instances of the edited chip. */
export function remapInChip(def: ChipDef, chipId: string, inMap: Map<number, number>, outMap: Map<number, number>): void {
  const ids = new Set(def.body.comps.filter((x) => x.kind === 'chip' && x.chip === chipId).map((x) => x.id));
  if (!ids.size) return;
  def.body.wires = remapPins(def.body.comps, def.body.wires, chipId, inMap, outMap);
  def.ins = def.ins.map((targets) =>
    targets.flatMap((t) => {
      if (!ids.has(t.c)) return [t];
      const p = inMap.get(t.p);
      return p === undefined ? [] : [{ c: t.c, p }];
    }));
  def.outs = def.outs.map((r) => {
    if (!r || !ids.has(r.c)) return r;
    const p = outMap.get(r.p);
    return p === undefined ? null : { c: r.c, p };
  });
}

// ---------- importing chips from files and saves ----------

// Names don't count: a copy made on an earlier import was renamed, but is still the same chip.
const sameContent = (a: ChipDef, b: ChipDef) =>
  JSON.stringify([a.inputs, a.outputs, a.body, a.ins, a.outs]) === JSON.stringify([b.inputs, b.outputs, b.body, b.ins, b.outs]);

/** Points chip instances at different chip ids. Returns the same array if nothing changes. */
export function renameChipRefs(comps: Comp[], rename: Map<string, string>): Comp[] {
  if (!rename.size || !comps.some((x) => x.kind === 'chip' && x.chip && rename.has(x.chip))) return comps;
  return comps.map((x) => (x.kind === 'chip' && x.chip && rename.has(x.chip) ? { ...x, chip: rename.get(x.chip)! } : x));
}

/**
 * Works out what importing `incoming` chips into `library` should do, without
 * changing anything. A chip already in the library with the same id and content
 * is reused. If the id is taken by a *different* chip (it was edited since), the
 * incoming one is added as a copy under a new id, so the imported circuit keeps
 * working exactly as it was saved. `rename` maps incoming ids to the ids to use.
 */
export function planChipImport(
  library: Record<string, ChipDef>, incoming: ChipDef[], newId: () => string,
): { add: ChipDef[]; rename: Map<string, string> } {
  const fresh = new Map<string, string>(); // stable new ids across rounds
  let rename = new Map<string, string>();
  let add: ChipDef[] = [];
  for (let round = 0; round < 12; round++) {
    const nextRename = new Map<string, string>();
    const nextAdd: ChipDef[] = [];
    const taken = new Set(Object.keys(library));
    for (const d of incoming) {
      const body = { comps: renameChipRefs(d.body.comps, rename), wires: d.body.wires };
      const def: ChipDef = { ...d, body };
      const same = library[d.id] && sameContent(library[d.id], def)
        ? library[d.id]
        : Object.values(library).find((x) => sameContent(x, def));
      if (same) {
        if (same.id !== d.id) nextRename.set(d.id, same.id);
        continue;
      }
      let id = d.id;
      if (taken.has(id)) {
        if (!fresh.has(d.id)) fresh.set(d.id, newId());
        id = fresh.get(d.id)!;
        nextRename.set(d.id, id);
        const names = new Set([...Object.values(library), ...nextAdd].map((x) => x.name));
        let name = d.name, n = 2;
        while (names.has(name)) name = `${d.name.slice(0, 21)} ${n++}`;
        def.name = name;
      }
      def.id = id;
      taken.add(id);
      nextAdd.push(def);
    }
    const stable = nextRename.size === rename.size && [...nextRename].every(([k, v]) => rename.get(k) === v);
    rename = nextRename;
    add = nextAdd;
    if (stable) break;
  }
  return { add, rename };
}
