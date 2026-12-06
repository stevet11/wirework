// Circuit save format: validation for anything loaded from outside, plus the
// JSON file format used for export/import. Pure, no DOM.
import { checkChipDef } from './sim/chips';
import { BOARD_MAX, getChip, isEdgePin, KINDS, normalize, type ChipDef, type ChipLookup, type Circuit, type Comp, type Kind } from './sim/circuit';

export const FILE_FORMAT = 'wirework-circuit';
export const FILE_VERSION = 1;
const MAX_PARTS = 400;
const MAX_WIRES = 1200;

/** A named circuit for a level: what a save slot holds and what a file contains. */
export interface SavedCircuit {
  name: string;
  level: string;
  savedAt: number;
  circuit: Circuit;
  /** Custom chips the circuit uses (including nested ones), so it loads anywhere. */
  chips?: ChipDef[];
}

export class SaveError extends Error {}

export function toFile(save: SavedCircuit): string {
  return JSON.stringify({ format: FILE_FORMAT, version: FILE_VERSION, ...save }, null, 2);
}

export function fromFile(text: string): SavedCircuit {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SaveError('That file isn’t valid JSON.');
  }
  if (!isObj(raw) || raw.format !== FILE_FORMAT) throw new SaveError('That isn’t a Wirework circuit file.');
  if (typeof raw.version !== 'number' || raw.version > FILE_VERSION) {
    throw new SaveError('That file was made by a newer version of Wirework.');
  }
  // Chips first: the circuit's chip pins can only be checked once their definitions are known.
  const chips = checkChipList(raw.chips);
  const lookup: ChipLookup = (id) => chips.find((c) => c.id === id) ?? getChip(id);
  return {
    name: cleanName(raw.name) || 'Imported circuit',
    level: typeof raw.level === 'string' ? raw.level : '',
    savedAt: typeof raw.savedAt === 'number' ? raw.savedAt : Date.now(),
    circuit: checkCircuit(raw.circuit, lookup),
    ...(chips.length ? { chips } : {}),
  };
}

/** Validates a list of untrusted chip definitions, resolving chips that use other chips in dependency order. */
export function checkChipList(raw: unknown): ChipDef[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > 100) throw new SaveError('The chip data is damaged.');
  const pending = new Map<string, unknown>();
  for (const c of raw) if (isObj(c) && typeof c.id === 'string') pending.set(c.id, c);
  const done = new Map<string, ChipDef>();
  const lookup: ChipLookup = (id) => done.get(id) ?? getChip(id);
  // Resolve in dependency order (inner chips first); give up on cycles.
  for (let round = 0; round < 12 && pending.size; round++) {
    for (const [id, c] of [...pending]) {
      const deps = isObj(c) && isObj(c.body) && Array.isArray(c.body.comps)
        ? c.body.comps.filter((x: unknown) => isObj(x) && x.kind === 'chip').map((x: Record<string, unknown>) => String(x.chip))
        : [];
      if (deps.some((d: string) => pending.has(d) && d !== id)) continue;
      try {
        done.set(id, checkChipDef(c, lookup));
      } catch (err) {
        throw new SaveError(err instanceof Error ? err.message : 'The chip data is damaged.');
      }
      pending.delete(id);
    }
  }
  if (pending.size) throw new SaveError('The chip data is damaged (chips refer to each other in a loop).');
  return [...done.values()];
}

export function fileName(save: SavedCircuit): string {
  const slug = `${save.level}-${save.name}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `${slug || 'circuit'}.wirework.json`;
}

export const cleanName = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, 40) : '');

/** Validates untrusted circuit data and returns a clean, normalized copy. */
export function checkCircuit(raw: unknown, lookup: ChipLookup = getChip, editing = false): Circuit {
  const bad = () => new SaveError('The circuit data is damaged.');
  if (!isObj(raw) || !Array.isArray(raw.comps) || !Array.isArray(raw.wires)) throw bad();
  if (raw.comps.length > MAX_PARTS || raw.wires.length > MAX_WIRES) throw new SaveError('That circuit is too large.');

  const int = (v: unknown) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0 || n > 1e6) throw bad();
    return n;
  };
  const num = (v: unknown) => {
    const n = Number(v);
    if (!Number.isFinite(n)) throw bad();
    return n;
  };

  const comps = raw.comps.map((c: unknown): Comp => {
    // A chip's insides (a board being edited) have IN and OUT stand-ins for the chip's pins; a level's board never does.
    if (!isObj(c) || typeof c.kind !== 'string' || !(c.kind in KINDS) || (isEdgePin(c.kind as Kind) && !editing)) throw bad();
    if (c.kind === 'chip' && (typeof c.chip !== 'string' || c.chip.length > 64)) throw bad();
    return {
      id: int(c.id),
      kind: c.kind as Kind,
      x: clamp(num(c.x), 0, BOARD_MAX.w),
      y: clamp(num(c.y), 0, BOARD_MAX.h),
      ...(c.on === true ? { on: true } : {}),
      ...(c.kind === 'chip' ? { chip: c.chip as string } : {}),
      ...(isEdgePin(c.kind as Kind) && typeof c.name === 'string' ? { name: c.name.toUpperCase().slice(0, 4) } : {}),
    };
  });
  if (new Set(comps.map((c) => c.id)).size !== comps.length) throw bad();
  const wires = raw.wires.map((w: unknown) => {
    if (!isObj(w) || !isObj(w.from) || !isObj(w.to)) throw bad();
    return { from: { c: int(w.from.c), p: int(w.from.p) }, to: { c: int(w.to.c), p: int(w.to.p) } };
  });
  const nextId = Math.max(raw.nextId === undefined ? 1 : int(raw.nextId), ...comps.map((c) => c.id + 1), 1);
  // normalize() restores the robot's ports and drops wires to missing pins.
  return normalize({ comps, wires, nextId }, lookup, !editing);
}

// ---------- backups: chips and Workshop progress ----------

export const BACKUP_FORMAT = 'wirework-backup';
/** 2: Workshop stars use the rule that a chip counts as every part inside it. Version 1 stars are ignored. */
export const BACKUP_VERSION = 2;

/** One Workshop lesson's progress. */
export interface BackupProgress { solved?: boolean; starred?: boolean; circuit?: Circuit }

/** A file of chips, Workshop progress, or both. */
export interface Backup {
  savedAt: number;
  chips: ChipDef[];
  workshop: Record<string, BackupProgress>;
}

export function toBackupFile(b: Backup): string {
  return JSON.stringify({ format: BACKUP_FORMAT, version: BACKUP_VERSION, ...b }, null, 2);
}

export function fromBackupFile(text: string): Backup {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SaveError('That file isn’t valid JSON.');
  }
  if (isObj(raw) && raw.format === FILE_FORMAT) throw new SaveError('That is a circuit file. Use Import in the Saves dialog for it.');
  if (!isObj(raw) || raw.format !== BACKUP_FORMAT) throw new SaveError('That isn’t a Wirework backup file.');
  if (typeof raw.version !== 'number' || raw.version > BACKUP_VERSION) {
    throw new SaveError('That file was made by a newer version of Wirework.');
  }
  const chips = checkChipList(raw.chips);
  const lookup: ChipLookup = (id) => chips.find((c) => c.id === id) ?? getChip(id);
  const workshop: Record<string, BackupProgress> = {};
  if (raw.workshop !== undefined) {
    if (!isObj(raw.workshop) || Object.keys(raw.workshop).length > 100) throw new SaveError('The Workshop data is damaged.');
    for (const [id, p] of Object.entries(raw.workshop)) {
      if (!/^[\w-]{1,40}$/.test(id) || !isObj(p)) throw new SaveError('The Workshop data is damaged.');
      workshop[id] = {
        ...(p.solved === true ? { solved: true } : {}),
        ...(p.starred === true && raw.version >= 2 ? { starred: true } : {}),
        ...(p.circuit !== undefined ? { circuit: checkCircuit(p.circuit, lookup, true) } : {}),
      };
    }
  }
  return { savedAt: typeof raw.savedAt === 'number' ? raw.savedAt : Date.now(), chips, workshop };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
