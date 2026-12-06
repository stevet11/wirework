import { beforeEach, describe, expect, it } from 'vitest';
import { applyBackup, buildBackup, chipsWithDeps, type BackupTarget, type WorkshopProgress } from '../src/backup';
import { fromBackupFile, fromFile, SaveError, toBackupFile, toFile } from '../src/saves';
import { planChipImport, renameChipRefs, toEditBoard } from '../src/sim/chips';
import { setChips, type ChipDef, type Circuit } from '../src/sim/circuit';
import { checkLesson, LESSONS } from '../src/workshop';

const toggle = LESSONS.find((l) => l.id === 'toggle')!;
const pulseLesson = LESSONS.find((l) => l.id === 'pulse')!;

/** A chip that wraps another chip, to test dependencies. */
const wrapper = (inner: string): ChipDef => ({
  id: 'wrap', name: 'WRAP', inputs: ['A'], outputs: ['Q'],
  body: { comps: [{ id: 1, kind: 'chip', chip: inner, x: 100, y: 100 }], wires: [] },
  ins: [[{ c: 1, p: 0 }]], outs: [{ c: 1, p: 0 }],
});

const pulseChip = (): ChipDef => ({ ...structuredClone(pulseLesson.reference), id: 'ws-pulse' });

/** The Toggle lesson's board with a working design: PULSE chip, XOR, and a DELAY in a loop. */
function workingBoard(): Circuit {
  const stub = { ...toggle.reference, body: { comps: [], wires: [] }, ins: [[]], outs: [null] };
  const c = toEditBoard(stub as ChipDef).circuit;
  const inId = c.comps.find((x) => x.kind === 'pinIn')!.id, outId = c.comps.find((x) => x.kind === 'pinOut')!.id;
  c.comps.push({ id: 30, kind: 'chip', chip: 'ws-pulse', x: 200, y: 200 }, { id: 31, kind: 'xor', x: 300, y: 200 }, { id: 32, kind: 'delay', x: 300, y: 300 });
  const w = (a: number, ap: number, b: number, bp: number) => c.wires.push({ from: { c: a, p: ap }, to: { c: b, p: bp } });
  w(inId, 0, 30, 0); w(30, 0, 31, 0); w(32, 0, 31, 1); w(31, 0, 32, 0); w(31, 0, outId, 0);
  c.nextId = 40;
  return c;
}

let library: Record<string, ChipDef>;
let progress: Record<string, WorkshopProgress>;
let persisted: number;
const target = (): BackupTarget => ({
  library, progress,
  persist: () => { persisted++; },
  mergeMany: (defs, circuits) => {
    const { add, rename } = planChipImport(library, defs, () => `copy-${Object.keys(library).length}`);
    for (const d of add) library[d.id] = d;
    return rename.size ? circuits.map((c) => ({ ...c, comps: renameChipRefs(c.comps, rename) })) : circuits;
  },
});

beforeEach(() => {
  library = { 'ws-pulse': pulseChip() };
  progress = {};
  persisted = 0;
  setChips(Object.values(library));
});

describe('backups', () => {
  it('exports a chip together with the chips it uses, innermost first', () => {
    library.wrap = wrapper('ws-pulse');
    expect(chipsWithDeps(library, ['wrap']).map((d) => d.id)).toEqual(['wrap', 'ws-pulse']);
    const back = fromBackupFile(toBackupFile(buildBackup({ library, progress }, { chips: ['wrap'] })));
    expect(back.chips.map((d) => d.id).sort()).toEqual(['wrap', 'ws-pulse']);
  });

  it('round-trips a Workshop board with its pins, names and chips, and it still solves the lesson', () => {
    progress.toggle = { circuit: workingBoard() };
    const file = toBackupFile(buildBackup({ library, progress }, { workshop: true }));
    const back = fromBackupFile(file);
    expect(back.chips.map((d) => d.id)).toEqual(['ws-pulse']); // pulled in by the board
    const board = back.workshop.toggle.circuit!;
    expect(board.comps.filter((x) => x.kind === 'pinIn' || x.kind === 'pinOut').map((x) => x.name)).toEqual(['IN', 'Q']);
    expect(checkLesson(toggle, board).solved).toBe(true);
  });

  it('a solved lesson brings its chip, and is marked solved on import', () => {
    library['ws-toggle'] = { ...structuredClone(toggle.reference), id: 'ws-toggle' };
    progress.toggle = { solved: true, starred: true };
    const b = buildBackup({ library, progress }, { workshop: true });
    expect(b.chips.map((d) => d.id)).toContain('ws-toggle');

    library = {};
    progress = {};
    setChips([]);
    const msg = applyBackup(target(), fromBackupFile(toBackupFile(b)));
    expect(progress.toggle).toEqual({ solved: true, starred: true });
    expect(library['ws-toggle']).toBeDefined();
    expect(msg).toContain('1 Workshop lesson updated');
    expect(persisted).toBeGreaterThan(0);
  });

  it('keeps a board you already have, and only fills in a missing one', () => {
    const theirs = workingBoard();
    const mine = structuredClone(theirs);
    mine.comps.pop(); // a different board
    const file = fromBackupFile(toBackupFile(buildBackup({ library, progress: { toggle: { circuit: theirs }, mux: { circuit: workingBoard() } } }, { workshop: true })));
    progress = { toggle: { circuit: mine } };
    const msg = applyBackup(target(), file);
    expect(progress.toggle.circuit).toEqual(mine);
    expect(progress.mux.circuit).toBeDefined();
    expect(msg).toContain('kept your own board on 1 lesson');
  });

  it('a solved lesson in the file drops your unfinished board', () => {
    progress = { toggle: { circuit: workingBoard() } };
    applyBackup(target(), { savedAt: 0, chips: [], workshop: { toggle: { solved: true } } });
    expect(progress.toggle).toEqual({ solved: true });
  });

  it('ignores lessons this version does not have, and adds a differing chip as a copy', () => {
    const edited = pulseChip();
    edited.body.comps.push({ id: 99, kind: 'not', x: 0, y: 0 }); // same id, different insides
    const msg = applyBackup(target(), { savedAt: 0, chips: [edited], workshop: { 'no-such-lesson': { solved: true } } });
    expect(progress['no-such-lesson']).toBeUndefined();
    expect(Object.keys(library)).toHaveLength(2);
    expect(msg).toContain('1 new chip');
  });

  it('reports a file with nothing new', () => {
    const msg = applyBackup(target(), { savedAt: 0, chips: [pulseChip()], workshop: {} });
    expect(msg).toContain('no new chips');
  });

  it('ignores stars from version 1 files, made when a chip counted as one part', () => {
    const file = (version: number) => JSON.stringify({ format: 'wirework-backup', version, chips: [], workshop: { toggle: { solved: true, starred: true } } });
    expect(fromBackupFile(file(1)).workshop.toggle).toEqual({ solved: true });
    expect(fromBackupFile(file(2)).workshop.toggle).toEqual({ solved: true, starred: true });
  });

  it('rejects things that are not backups', () => {
    expect(() => fromBackupFile('nope')).toThrow(SaveError);
    expect(() => fromBackupFile(JSON.stringify({ format: 'something-else' }))).toThrow('backup');
    expect(() => fromBackupFile(JSON.stringify({ format: 'wirework-backup', version: 99 }))).toThrow('newer');
    expect(() => fromBackupFile(JSON.stringify({ format: 'wirework-backup', version: 1, workshop: { 'bad id!': {} } }))).toThrow('damaged');
    expect(() => fromBackupFile(JSON.stringify({ format: 'wirework-backup', version: 1, workshop: { toggle: { circuit: { comps: [{ id: 1, kind: 'nope', x: 0, y: 0 }], wires: [] } } } }))).toThrow(SaveError);
  });

  it('tells a circuit file from a backup in both directions', () => {
    const circuitFile = toFile({ name: 'x', level: 'the-corner', savedAt: 1, circuit: workingBoard() });
    expect(() => fromBackupFile(circuitFile)).toThrow('circuit file');
    expect(() => fromFile(toBackupFile({ savedAt: 1, chips: [], workshop: {} }))).toThrow('circuit file');
  });

  it('a level circuit still may not contain chip pins', () => {
    const circuitFile = toFile({ name: 'x', level: 'the-corner', savedAt: 1, circuit: workingBoard() });
    expect(() => fromFile(circuitFile)).toThrow(SaveError);
  });
});
