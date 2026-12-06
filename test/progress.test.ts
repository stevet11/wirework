import { describe, expect, it } from 'vitest';
import { blankMap } from '../src/customLevels';
import { earnedStar, emptySave, parseSave, PARTS_RULE, recordWin } from '../src/progress';

/** A save as an older version of the game stored it: chips counted as one part, no partsRule. */
const oldSave = () => ({
  level: 3,
  circuits: { 'power-up': { comps: [], wires: [], nextId: 1 } },
  solved: { 'power-up': { ticks: 9, parts: 1 }, labyrinth: { ticks: 64, parts: 8 } },
  slots: {},
  chips: {},
  custom: [],
  workshop: {
    toggle: { solved: true, starred: true },
    pulse: { circuit: { comps: [], wires: [], nextId: 1 } },
  },
  tutorialDone: true,
});

describe('browser save', () => {
  it('starts fresh, on the current rule, when there is no save or it is damaged', () => {
    for (const text of [null, '', 'not json', 'null', '[]', '42']) {
      const s = parseSave(text);
      expect(s, String(text)).toEqual(emptySave());
      expect(s.partsRule).toBe(PARTS_RULE);
    }
  });

  it('upgrades an old save: part counts and stars go, everything else stays', () => {
    const s = parseSave(JSON.stringify(oldSave()));
    expect(s.partsRule).toBe(PARTS_RULE);
    expect(s.solved).toEqual({ 'power-up': { ticks: 9 }, labyrinth: { ticks: 64 } });
    expect(s.workshop.toggle).toEqual({ solved: true });
    expect(s.workshop.pulse).toEqual({ circuit: { comps: [], wires: [], nextId: 1 } });
    expect(s.level).toBe(3);
    expect(s.tutorialDone).toBe(true);
    expect(s.circuits['power-up']).toEqual({ comps: [], wires: [], nextId: 1 });
  });

  it('leaves a save on the current rule alone, so the upgrade happens only once', () => {
    const upgraded = parseSave(JSON.stringify(oldSave()));
    upgraded.solved['power-up'] = recordWin(upgraded.solved['power-up'], { ticks: 10, parts: 1 });
    upgraded.workshop.toggle.starred = true;
    const again = parseSave(JSON.stringify(upgraded));
    expect(again.solved['power-up']).toEqual({ ticks: 9, parts: 1 });
    expect(again.workshop.toggle).toEqual({ solved: true, starred: true });
  });

  it('upgrades a save from an unknown older rule too', () => {
    const s = parseSave(JSON.stringify({ ...oldSave(), partsRule: 1 }));
    expect(s.solved.labyrinth).toEqual({ ticks: 64 });
  });

  it('keeps valid custom levels and drops damaged ones', () => {
    const custom = [
      { id: 'custom-ok', name: 'Fine', map: blankMap(5, 3) },
      { id: 'custom-bad', name: 'Broken', map: 'nope' },
      { id: 'not-custom', name: 'Wrong id', map: blankMap(5, 3) },
    ];
    const s = parseSave(JSON.stringify({ ...oldSave(), custom }));
    expect(s.custom.map((l) => l.id)).toEqual(['custom-ok']);
  });
});

describe('recording results', () => {
  it('keeps the fewest ticks and the fewest parts, each on its own', () => {
    expect(recordWin(undefined, { ticks: 20, parts: 5 })).toEqual({ ticks: 20, parts: 5 });
    expect(recordWin({ ticks: 20, parts: 5 }, { ticks: 30, parts: 3 })).toEqual({ ticks: 20, parts: 3 });
    expect(recordWin({ ticks: 20, parts: 5 }, { ticks: 10, parts: 9 })).toEqual({ ticks: 10, parts: 5 });
  });

  it('takes the new part count when the old one was cleared by the upgrade', () => {
    expect(recordWin({ ticks: 64 }, { ticks: 70, parts: 48 })).toEqual({ ticks: 64, parts: 48 });
  });

  it('gives a star only for a current-rule count at or under par', () => {
    expect(earnedStar({ ticks: 9, parts: 6 }, 6)).toBe(true);
    expect(earnedStar({ ticks: 9, parts: 7 }, 6)).toBe(false);
    expect(earnedStar({ ticks: 9 }, 6)).toBe(false); // cleared by the upgrade
    expect(earnedStar({ ticks: 9, parts: 1 }, undefined)).toBe(false); // free play has no par
    expect(earnedStar(undefined, 6)).toBe(false);
  });
});
