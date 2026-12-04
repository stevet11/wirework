// Backups: which chips and Workshop progress go into a file, and how a file merges back in.
// Pure, no DOM.
import { usedChips } from './sim/chips';
import type { ChipDef, Circuit } from './sim/circuit';
import type { Backup, BackupProgress } from './saves';
import { chipIdFor, LESSONS } from './workshop';

/** Workshop progress as the game stores it. */
export interface WorkshopProgress {
  solved?: boolean;
  starred?: boolean;
  /** Work in progress on the lesson's board. */
  circuit?: Circuit;
}

/** The given chips plus every chip they use, innermost first so a file always loads in order. */
export function chipsWithDeps(library: Record<string, ChipDef>, ids: Iterable<string>): ChipDef[] {
  const out = new Map<string, ChipDef>();
  const add = (id: string) => {
    const def = library[id];
    if (!def || out.has(id)) return;
    out.set(id, def); // set before recursing so a loop can't run forever
    for (const dep of usedChips(def.body.comps, (x) => library[x])) add(dep);
  };
  for (const id of ids) add(id);
  return [...out.values()];
}

/** Workshop progress worth keeping: solved lessons, stars, and boards in progress. */
export function workshopSnapshot(progress: Record<string, WorkshopProgress>): Record<string, BackupProgress> {
  const out: Record<string, BackupProgress> = {};
  for (const lesson of LESSONS) {
    const p = progress[lesson.id];
    if (!p || !(p.solved || p.starred || p.circuit)) continue;
    out[lesson.id] = {
      ...(p.solved ? { solved: true } : {}),
      ...(p.starred ? { starred: true } : {}),
      ...(p.circuit ? { circuit: structuredClone(p.circuit) } : {}),
    };
  }
  return out;
}

export function buildBackup(host: Pick<BackupTarget, 'library' | 'progress'>, what: { chips?: string[]; workshop?: boolean }): Backup {
  const workshop = what.workshop ? workshopSnapshot(host.progress) : {};
  const ids = new Set(what.chips ?? []);
  if (what.workshop) {
    // Boards in progress use chips, and a solved lesson's own chip comes with it.
    for (const lesson of LESSONS) {
      if (workshop[lesson.id]?.solved) ids.add(chipIdFor(lesson));
    }
    for (const p of Object.values(workshop)) if (p.circuit) for (const id of usedChips(p.circuit.comps, (x) => host.library[x])) ids.add(id);
  }
  return { savedAt: Date.now(), chips: structuredClone(chipsWithDeps(host.library, ids)), workshop };
}

/** What applyBackup needs: the stored library and progress, and a way to merge incoming chips. */
export interface BackupTarget {
  library: Record<string, ChipDef>;
  progress: Record<string, WorkshopProgress>;
  /** Adds chips that arrived in a file, returning the circuits pointed at the right chips. */
  mergeMany(chips: ChipDef[], circuits: Circuit[]): Circuit[];
  persist(): void;
}

/** Merges a backup into the stored library and progress. Never overwrites a board you are working on. */
export function applyBackup(host: BackupTarget, b: Backup): string {
  const known = (id: string) => LESSONS.some((l) => l.id === id);
  const ids = Object.keys(b.workshop).filter(known);
  const boards = ids.filter((id) => b.workshop[id].circuit);
  const before = Object.keys(host.library).length;
  const merged = host.mergeMany(b.chips, boards.map((id) => b.workshop[id].circuit!));
  let lessons = 0, kept = 0;
  for (const id of ids) {
    const inc = b.workshop[id];
    const mine = host.progress[id] ?? {};
    const next: WorkshopProgress = { ...mine };
    if (inc.solved) next.solved = true;
    if (inc.starred) next.starred = true;
    const board = inc.circuit ? merged[boards.indexOf(id)] : undefined;
    if (next.solved) delete next.circuit; // a finished lesson has no work in progress
    else if (board && !next.circuit) next.circuit = board;
    else if (board && JSON.stringify(next.circuit) !== JSON.stringify(board)) kept++;
    if (JSON.stringify(next) !== JSON.stringify(mine)) lessons++;
    host.progress[id] = next;
  }
  host.persist();
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const parts: string[] = [];
  const added = Object.keys(host.library).length - before;
  if (b.chips.length) parts.push(added > 0 ? `${plural(added, 'new chip')}` : 'no new chips (you already have them)');
  if (ids.length) parts.push(`${plural(lessons, 'Workshop lesson')} updated`);
  if (kept) parts.push(`kept your own board on ${plural(kept, 'lesson')}`);
  return parts.length ? parts.join(', ') : 'nothing in that file was new';
}
