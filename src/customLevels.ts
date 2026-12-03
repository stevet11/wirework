// Player-made levels: validation, the file format, and map-editing helpers. Pure, no DOM.
import type { LevelDef } from './sim/world';

export const LEVEL_FORMAT = 'wirework-level';
export const LEVEL_VERSION = 1;
export const LIMITS = { minW: 5, maxW: 40, minH: 3, maxH: 24, name: 40, brief: 600, hint: 600, par: 99 };
/** Everything a map may contain: wall, floor, robot start, goal, plate, door, marker, and empty space. */
export const TILE_CHARS = '#.RGPDM ';

export class LevelError extends Error {}

export const isCustomLevel = (l: { id: string }) => l.id.startsWith('custom-');

export function newLevelId(taken: ReadonlySet<string>): string {
  for (;;) {
    const id = `custom-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
    if (!taken.has(id)) return id;
  }
}

/** A walled room with the robot in one corner and the goal in the other. */
export function blankMap(w = 11, h = 7): string[] {
  const rows = Array.from({ length: h }, (_, y) =>
    Array.from({ length: w }, (_, x): string => (x === 0 || y === 0 || x === w - 1 || y === h - 1 ? '#' : '.')));
  rows[1][1] = 'R';
  rows[h - 2][w - 2] = 'G';
  return rows.map((r) => r.join(''));
}

/** Crops or pads a map (padding is empty space), and keeps exactly one robot start. */
export function resizeMap(map: string[], w: number, h: number): string[] {
  const rows = Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => map[y]?.[x] ?? ' '));
  return ensureRobot(rows.map((r) => r.join('')));
}

/** Exactly one R: extra ones become floor, and a missing one goes on the first floor tile. */
export function ensureRobot(map: string[]): string[] {
  const rows = map.map((r) => r.split(''));
  let seen = false;
  for (const row of rows) {
    row.forEach((ch, x) => {
      if (ch !== 'R') return;
      if (seen) row[x] = '.';
      seen = true;
    });
  }
  if (!seen) {
    const spot = rows.flatMap((r, y) => r.map((ch, x) => ({ ch, x, y }))).find((c) => c.ch === '.' || c.ch === 'G' || c.ch === 'M');
    const [x, y] = spot ? [spot.x, spot.y] : [0, 0];
    if (rows[y]?.length) rows[y][x] = 'R';
  }
  return rows.map((r) => r.join(''));
}

/** Puts a wall in every empty space that touches a room tile (diagonals too). */
export function wallIn(map: string[]): string[] {
  const at = (x: number, y: number) => map[y]?.[x] ?? ' ';
  return map.map((row, y) => row.split('').map((ch, x) => {
    if (ch !== ' ') return ch;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const n = at(x + dx, y + dy);
      if (n !== ' ' && n !== '#') return '#';
    }
    return ch;
  }).join(''));
}

/** Can the robot reach a goal? Doors count as open only if a plate can be reached first. */
export function goalReachable(map: string[]): boolean {
  const h = map.length, w = Math.max(0, ...map.map((r) => r.length));
  const at = (x: number, y: number) => map[y]?.[x] ?? ' ';
  const start = map.flatMap((r, y) => r.split('').map((ch, x) => ({ ch, x, y }))).find((c) => c.ch === 'R');
  if (!start) return false;
  const flood = (doorsOpen: boolean) => {
    const seen = new Set<number>([start.y * w + start.x]);
    const queue = [[start.x, start.y]];
    while (queue.length) {
      const [x, y] = queue.pop()!;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy, t = at(nx, ny);
        if (nx < 0 || ny < 0 || nx >= w || ny >= h || t === '#' || t === ' ' || (t === 'D' && !doorsOpen)) continue;
        if (seen.has(ny * w + nx)) continue;
        seen.add(ny * w + nx);
        queue.push([nx, ny]);
      }
    }
    return [...seen].map((i) => at(i % w, Math.floor(i / w)));
  };
  let tiles = flood(false);
  if (tiles.includes('P')) tiles = flood(true);
  return tiles.includes('G');
}

/** What is wrong (blocking) or doubtful (just a warning) about a level. */
export function levelProblems(level: Pick<LevelDef, 'map' | 'sandbox'>): { errors: string[]; warnings: string[] } {
  const errors: string[] = [], warnings: string[] = [];
  const all = level.map.join('');
  if (!all.includes('R')) errors.push('The robot needs a start tile.');
  if (!level.sandbox && !all.includes('G')) errors.push('Add a goal tile, or tick Free play.');
  if (!level.sandbox && all.includes('G') && all.includes('R') && !goalReachable(level.map)) {
    warnings.push('The robot can’t reach the goal. Check for walls, or a door with no plate to open it.');
  }
  if (all.includes('D') && !all.includes('P')) warnings.push('There’s a door but no plate to open it.');
  return { errors, warnings };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\r/g, '').trim().slice(0, max) : '');

/** Validates untrusted level data (from storage or a file) and returns a clean copy. */
export function checkLevel(raw: unknown, id: string): LevelDef {
  const bad = (why: string) => new LevelError(`That level is damaged (${why}).`);
  if (!isObj(raw)) throw bad('not an object');
  if (!Array.isArray(raw.map) || raw.map.some((r) => typeof r !== 'string')) throw bad('map');
  const rows = raw.map as string[];
  const w = Math.max(...rows.map((r) => r.length));
  if (rows.length < LIMITS.minH || rows.length > LIMITS.maxH || w < LIMITS.minW || w > LIMITS.maxW) {
    throw new LevelError(`A map must be ${LIMITS.minW}–${LIMITS.maxW} wide and ${LIMITS.minH}–${LIMITS.maxH} tall.`);
  }
  const map = rows.map((r) => r.padEnd(w, ' ').split('').map((ch) => (TILE_CHARS.includes(ch) ? ch : ' ')).join(''));
  if (map.join('').split('R').length !== 2) throw new LevelError('A map needs exactly one robot start (R).');
  const sandbox = raw.sandbox === true;
  if (!sandbox && !map.join('').includes('G')) throw new LevelError('A map needs a goal (G), or must be free play.');
  const par = typeof raw.par === 'number' && Number.isInteger(raw.par) && raw.par >= 1 && raw.par <= LIMITS.par ? raw.par : undefined;
  return {
    id,
    name: text(raw.name, LIMITS.name) || 'My level',
    brief: text(raw.brief, LIMITS.brief) || (sandbox ? 'Free play.' : 'Reach the goal.'),
    hint: text(raw.hint, LIMITS.hint),
    map,
    ...(sandbox ? { sandbox: true } : {}),
    ...(par !== undefined && !sandbox ? { par } : {}),
  };
}

export function levelToFile(level: LevelDef): string {
  const { name, brief, hint, map, sandbox, par } = level;
  return JSON.stringify({ format: LEVEL_FORMAT, version: LEVEL_VERSION, level: { name, brief, hint, map, sandbox, par } }, null, 2);
}

/** Reads a level file. The level gets the id you pass, never one from the file. */
export function levelFromFile(textData: string, id: string): LevelDef {
  let raw: unknown;
  try {
    raw = JSON.parse(textData);
  } catch {
    throw new LevelError('That file isn’t valid JSON.');
  }
  if (!isObj(raw) || raw.format !== LEVEL_FORMAT) throw new LevelError('That isn’t a Wirework level file.');
  if (typeof raw.version !== 'number' || raw.version > LEVEL_VERSION) throw new LevelError('That file was made by a newer version of Wirework.');
  return checkLevel(raw.level, id);
}

export function levelFileName(level: LevelDef): string {
  const slug = level.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'level';
  return `${slug}.wirework-level.json`;
}
