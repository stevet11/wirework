// The room the robot lives in. Pure logic, no DOM.
import type { Dir, Sensors, Thrust } from './circuit';

/** Map legend: # wall · floor, R robot start, G goal, P plate, D door, M marker, space = nothing */
export type Tile = '#' | '.' | 'G' | 'P' | 'D' | 'M' | ' ';

export interface LevelDef {
  id: string;
  name: string;
  brief: string;
  hint: string;
  map: string[];
  sandbox?: boolean;
  /** Target part count; solving with this many or fewer earns a star. */
  par?: number;
}

export const DELTA: Record<Dir, readonly [number, number]> = {
  N: [0, -1], E: [1, 0], S: [0, 1], W: [-1, 0],
};

export type MoveResult = 'idle' | 'move' | 'bump' | 'stall';

const NO_THRUST: Thrust = { N: false, E: false, S: false, W: false };
const NO_SENSORS: Sensors = { N: false, E: false, S: false, W: false, floor: false };

export class World {
  readonly w: number;
  readonly h: number;
  readonly tiles: Tile[][];
  private readonly startX: number;
  private readonly startY: number;

  x = 0;
  y = 0;
  prevX = 0;
  prevY = 0;
  facing: Dir = 'E';
  doorsOpen = false;
  won = false;
  last: MoveResult = 'idle';
  lastDir: Dir | null = null;
  thrust: Thrust = { ...NO_THRUST };
  sensors: Sensors = { ...NO_SENSORS };

  constructor(readonly level: LevelDef) {
    this.h = level.map.length;
    this.w = Math.max(...level.map.map((r) => r.length));
    let sx = -1, sy = -1;
    this.tiles = level.map.map((row, y) =>
      Array.from({ length: this.w }, (_, x) => {
        const ch = row[x] ?? ' ';
        if (ch === 'R') { sx = x; sy = y; return '.'; }
        return ('#.GPDM '.includes(ch) ? ch : ' ') as Tile;
      }),
    );
    if (sx < 0) throw new Error(`level ${level.id} has no robot start`);
    this.startX = sx;
    this.startY = sy;
    this.reset();
  }

  reset(): void {
    this.x = this.prevX = this.startX;
    this.y = this.prevY = this.startY;
    this.facing = 'E';
    this.doorsOpen = false;
    this.won = false;
    this.last = 'idle';
    this.lastDir = null;
    this.thrust = { ...NO_THRUST };
    this.sensors = this.readSensors();
  }

  tile(x: number, y: number): Tile {
    return this.tiles[y]?.[x] ?? ' ';
  }

  solid(x: number, y: number): boolean {
    const t = this.tile(x, y);
    return t === '#' || t === ' ' || (t === 'D' && !this.doorsOpen);
  }

  readSensors(): Sensors {
    const s = (d: Dir) => this.solid(this.x + DELTA[d][0], this.y + DELTA[d][1]);
    return { N: s('N'), E: s('E'), S: s('S'), W: s('W'), floor: this.tile(this.x, this.y) === 'M' };
  }

  /**
   * Opposite thrusters cancel. If what's left points two ways at once
   * (e.g. east + south), the robot stalls.
   */
  apply(thrust: Thrust): MoveResult {
    this.thrust = thrust;
    this.prevX = this.x;
    this.prevY = this.y;
    const dx = (thrust.E ? 1 : 0) - (thrust.W ? 1 : 0);
    const dy = (thrust.S ? 1 : 0) - (thrust.N ? 1 : 0);
    this.lastDir = null;

    if (dx !== 0 && dy !== 0) {
      this.last = 'stall';
    } else if (dx === 0 && dy === 0) {
      this.last = 'idle';
    } else {
      const dir: Dir = dx > 0 ? 'E' : dx < 0 ? 'W' : dy > 0 ? 'S' : 'N';
      this.facing = dir;
      this.lastDir = dir;
      if (this.solid(this.x + dx, this.y + dy)) {
        this.last = 'bump';
      } else {
        this.x += dx;
        this.y += dy;
        this.last = 'move';
      }
    }

    const under = this.tile(this.x, this.y);
    if (under === 'P') this.doorsOpen = true;
    if (under === 'G' && !this.level.sandbox) this.won = true;
    return this.last;
  }
}
