import { describe, expect, it } from 'vitest';
import {
  blankMap, checkLevel, ensureRobot, goalReachable, levelFromFile, levelProblems, levelToFile, newLevelId, resizeMap, wallIn,
  LevelError,
} from '../src/customLevels';
import { Game } from '../src/sim/game';
import { newCircuit, connect, addPart, portId } from '../src/sim/circuit';

describe('custom levels', () => {
  it('a blank map is playable: walk east then south to the goal', () => {
    const level = checkLevel({ name: 'Blank', map: blankMap(5, 3) }, 'custom-a');
    expect(level.map).toEqual(['#####', '#R.G#', '#####']);
    const c = newCircuit();
    connect(c, { c: addPart(c, 'battery', 200, 200).id, p: 0 }, { c: portId(c, 'thrE'), p: 0 });
    const g = new Game(level, c);
    for (let i = 0; i < 10 && !g.world.won; i++) g.tick();
    expect(g.world.won).toBe(true);
  });

  it('keeps exactly one robot when resizing', () => {
    expect(resizeMap(blankMap(7, 5), 3, 3).join('').split('R')).toHaveLength(2);
    expect(ensureRobot(['#..G#', '#RR.#']).join('').split('R')).toHaveLength(2);
    const grown = resizeMap(['#R.G#'], 7, 2);
    expect(grown).toEqual(['#R.G#  ', '       ']);
  });

  it('walls in the room and finds an unreachable goal', () => {
    expect(wallIn([' R.G ']).map((r) => r)).toEqual(['#R.G#']);
    expect(goalReachable(['#R.G#'])).toBe(true);
    expect(goalReachable(['#R#G#'])).toBe(false);
    expect(goalReachable(['#RDG#'])).toBe(false);
    expect(goalReachable(['#RPDG#'])).toBe(true);
    expect(levelProblems({ map: ['#R#G#'] }).warnings).toHaveLength(1);
    expect(levelProblems({ map: ['#R..#'] }).errors).toHaveLength(1);
    expect(levelProblems({ map: ['#R..#'], sandbox: true }).errors).toHaveLength(0);
  });

  it('cleans untrusted data', () => {
    const l = checkLevel({ name: '  Big  '.repeat(30), brief: 5, hint: 'h', map: ['#R.G#', '#x#', ''], par: 3.5, evil: true }, 'custom-b');
    expect(l.name.length).toBeLessThanOrEqual(40);
    expect(l.brief).toBe('Reach the goal.');
    expect(l.map).toEqual(['#R.G#', '# #  ', '     ']);
    expect(l.par).toBeUndefined();
    expect(Object.keys(l)).not.toContain('evil');
    expect(() => checkLevel({ map: ['#R.G#', '#R.G#', '#####'] }, 'x')).toThrow(LevelError); // two robots
    expect(() => checkLevel({ map: ['#R..#', '#...#', '#####'] }, 'x')).toThrow(LevelError); // no goal
    expect(() => checkLevel({ map: ['#R.G#'] }, 'x')).toThrow(LevelError); // too short
    expect(() => checkLevel({ map: Array(30).fill('#R.G#') }, 'x')).toThrow(LevelError);
    expect(() => checkLevel('nope', 'x')).toThrow(LevelError);
    expect(checkLevel({ map: ['#R..#', '#...#', '#####'], sandbox: true, par: 4 }, 'x').par).toBeUndefined();
  });

  it('round-trips through a file and ignores the id in it', () => {
    const level = checkLevel({ name: 'Mine', brief: 'b', hint: 'h', par: 2, map: blankMap(6, 4) }, 'custom-c');
    const back = levelFromFile(levelToFile(level), 'custom-d');
    expect(back).toEqual({ ...level, id: 'custom-d' });
    expect(() => levelFromFile('{', 'x')).toThrow(LevelError);
    expect(() => levelFromFile('{"format":"other"}', 'x')).toThrow(LevelError);
    expect(() => levelFromFile(JSON.stringify({ format: 'wirework-level', version: 99, level: {} }), 'x')).toThrow(LevelError);
  });

  it('makes ids that start with custom- and avoid taken ones', () => {
    const id = newLevelId(new Set());
    expect(id.startsWith('custom-')).toBe(true);
    expect(newLevelId(new Set([id]))).not.toBe(id);
  });
});
