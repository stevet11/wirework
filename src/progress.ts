// The player's saved progress in browser storage: loading, upgrading old saves,
// and recording results. Pure, no DOM, so it can be tested.
import type { WorkshopProgress } from './backup';
import { checkLevel } from './customLevels';
import type { SavedCircuit } from './saves';
import type { ChipDef, Circuit } from './sim/circuit';
import type { LevelDef } from './sim/world';

/** Best result on a level. `parts` is missing for results from before chips counted their insides. */
export interface Best { ticks: number; parts?: number }

export interface Save {
  level: number;
  circuits: Record<string, Circuit>; // the working board for each level (autosaved)
  solved: Record<string, Best>;
  slots: Record<string, SavedCircuit[]>; // named saves for each level
  chips: Record<string, ChipDef>; // custom chip library, shared by every level
  custom: LevelDef[]; // levels the player made
  workshop: Record<string, WorkshopProgress>; // Workshop lessons: solved, and work in progress
  tutorialDone?: boolean;
  /** Which part-counting rule the stored part counts and stars were made under. */
  partsRule?: number;
}

export const SAVE_KEY = 'wirework.v1';

/** 2: a chip counts as every part inside it. Results from rule 1 (a chip was one part) lose their counts and stars. */
export const PARTS_RULE = 2;

export const emptySave = (): Save =>
  ({ level: 0, circuits: {}, solved: {}, slots: {}, chips: {}, custom: [], workshop: {}, tutorialDone: false, partsRule: PARTS_RULE });

/** Drops part counts and stars recorded under an older counting rule. Levels and lessons stay solved. */
function forgetOldCounts(s: Save): Save {
  if (s.partsRule === PARTS_RULE) return s;
  for (const best of Object.values(s.solved)) delete best.parts;
  for (const p of Object.values(s.workshop)) delete p.starred;
  s.partsRule = PARTS_RULE;
  return s;
}

/** Reads a save from its stored text. Missing or damaged saves start fresh; old saves are upgraded. */
export function parseSave(text: string | null): Save {
  try {
    const raw = JSON.parse(text ?? '') as Partial<Save>;
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return emptySave();
    return forgetOldCounts({
      level: raw.level ?? 0,
      circuits: raw.circuits ?? {},
      solved: raw.solved ?? {},
      slots: raw.slots ?? {},
      chips: raw.chips ?? {},
      workshop: raw.workshop ?? {},
      custom: (Array.isArray(raw.custom) ? raw.custom : []).flatMap((l: unknown) => {
        try {
          const id = (l as { id?: unknown }).id;
          return typeof id === 'string' && /^custom-[\w-]{1,40}$/.test(id) ? [checkLevel(l, id)] : [];
        } catch {
          return []; // a damaged level is dropped rather than breaking the game
        }
      }),
      tutorialDone: raw.tutorialDone ?? false,
      partsRule: raw.partsRule,
    });
  } catch {
    return emptySave();
  }
}

/** Merges a new win into the best so far: fewest ticks and fewest parts, each on its own. */
export function recordWin(prev: Best | undefined, result: Required<Best>): Required<Best> {
  return prev
    ? { ticks: Math.min(prev.ticks, result.ticks), parts: Math.min(prev.parts ?? Infinity, result.parts) }
    : result;
}

/** A ★ needs a part count under the current rule, at or under the level's par. */
export const earnedStar = (best: Best | undefined, par: number | undefined): boolean =>
  best?.parts !== undefined && par !== undefined && best.parts <= par;
