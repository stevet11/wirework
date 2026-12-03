import { Runtime, settle, type Circuit } from './circuit';
import { World, type LevelDef, type MoveResult } from './world';

/** One level in play: the room, the robot's circuit, and its live signals. */
export class Game {
  readonly world: World;
  readonly rt = new Runtime();

  constructor(readonly level: LevelDef, public circuit: Circuit) {
    this.world = new World(level);
    this.preview();
  }

  get ticks(): number {
    return this.rt.tick;
  }

  /** Sense, think, act. */
  tick(): MoveResult {
    const sensors = this.world.readSensors();
    this.world.sensors = sensors;
    const thrust = settle(this.circuit, this.rt, sensors, true);
    const result = this.world.apply(thrust);
    this.rt.tick++;
    return result;
  }

  /** Re-evaluates the circuit in place (after an edit) without moving the robot. */
  preview(): void {
    const sensors = this.world.readSensors();
    this.world.sensors = sensors;
    this.world.thrust = settle(this.circuit, this.rt, sensors);
  }

  reset(): void {
    this.world.reset();
    this.rt.reset();
    this.preview();
  }
}
