# Wirework

A puzzle game about wiring logic circuits inside a small robot. You never steer it yourself:
you build its brain from sensors, gates and latches, then watch it find the exit.

## Run

```sh
npm install
npm run dev        # http://localhost:5173
npm test           # simulation + "every level is solvable" tests
npm run build      # static site in dist/
```

## How it plays

- **Room** (left): the robot, walls, goal, plates and doors, floor markers.
- **Circuit** (right): the robot's insides. Sensors (BUMP N/E/S/W, FLOOR) sit around the edge and act as outputs;
  thrusters (THRUST N/E/S/W) take inputs. Drag parts from the palette and wire output pins to input pins.
- Each tick: read sensors → settle the circuit → fire thrusters. Opposite thrusters cancel; two
  perpendicular thrusters at once stall the robot.
- Space = run/pause, → = step, R = reset, Ctrl+Z / Ctrl+Shift+Z = undo/redo, Del / right-click = remove,
  Ctrl+S = saves, M = sound on/off.
- 14 puzzle levels plus a sandbox. They cover NOT, latches, the floor sensor, AND, OR, XOR, latch reset, the clock, counting with latches, chains of latches, DELAY, and a wall follower.
- DELAY outputs what its input was on the previous tick. It only advances on real ticks, never when the board is re-evaluated after an edit.
- Each level has a **par**: a target part count. Solve it in par or fewer parts to earn a ★.
- Level 1 has a three-step guided tutorial that moves forward as you play. You can skip it, and it doesn't come back once you skip or finish it.
- Sound is generated with Web Audio (no audio files). Reduced-motion settings turn off the win confetti.

Your working circuit for each level is autosaved in localStorage.

## Saving and loading

**Saves** (top bar, or Ctrl+S) keeps named copies of a level's circuit. Saving under an existing
name replaces it. Loading is one undoable step, and deleting can be undone from the notice that appears.

**Export current** downloads the board as a `.wirework.json` file, and **Import…** loads one back. A file
remembers its level, so importing switches to that level. Imported files are validated: damaged
or oversized files are rejected, and missing robot ports are restored. The format is in `src/saves.ts`.

## Layout

- `src/sim/` — pure simulation (circuit evaluator, room, game tick). No DOM; unit-tested.
- `src/ui/` — canvas rendering for the room and the circuit editor, plus theme.
  `geometry.ts` puts every part and pin on a 10-unit grid; `router.ts` routes wires around parts
  with grid A* (turns, hugging parts and sharing tracks with other wires all cost extra).
- `src/saves.ts` — circuit file format and validation; `src/ui/savesDialog.ts` is its UI.
- `src/levels.ts` — level maps and text. Legend: `#` wall, `.` floor, `R` start, `G` goal, `P` plate, `D` door, `M` marker.
