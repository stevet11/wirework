// Circuit save format: validation for anything loaded from outside, plus the
// JSON file format used for export/import. Pure, no DOM.
import { KINDS, normalize, type Circuit, type Kind } from './sim/circuit';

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
  return {
    name: cleanName(raw.name) || 'Imported circuit',
    level: typeof raw.level === 'string' ? raw.level : '',
    savedAt: typeof raw.savedAt === 'number' ? raw.savedAt : Date.now(),
    circuit: checkCircuit(raw.circuit),
  };
}

export function fileName(save: SavedCircuit): string {
  const slug = `${save.level}-${save.name}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `${slug || 'circuit'}.wirework.json`;
}

export const cleanName = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, 40) : '');

/** Validates untrusted circuit data and returns a clean, normalized copy. */
export function checkCircuit(raw: unknown): Circuit {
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

  const comps = raw.comps.map((c: unknown) => {
    if (!isObj(c) || typeof c.kind !== 'string' || !(c.kind in KINDS)) throw bad();
    return {
      id: int(c.id),
      kind: c.kind as Kind,
      x: clamp(num(c.x), 0, 760),
      y: clamp(num(c.y), 0, 520),
      ...(c.on === true ? { on: true } : {}),
    };
  });
  if (new Set(comps.map((c) => c.id)).size !== comps.length) throw bad();
  const wires = raw.wires.map((w: unknown) => {
    if (!isObj(w) || !isObj(w.from) || !isObj(w.to)) throw bad();
    return { from: { c: int(w.from.c), p: int(w.from.p) }, to: { c: int(w.to.c), p: int(w.to.p) } };
  });
  const nextId = Math.max(raw.nextId === undefined ? 1 : int(raw.nextId), ...comps.map((c) => c.id + 1), 1);
  // normalize() restores the robot's ports and drops wires to missing pins.
  return normalize({ comps, wires, nextId });
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
