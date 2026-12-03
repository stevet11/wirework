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
- Space = run/pause, → = step, R = reset, Ctrl+Z / Ctrl+Shift+Z = undo/redo, Del / right-click = remove.

Progress and each level's circuit are saved in localStorage.

## Layout

- `src/sim/` — pure simulation (circuit evaluator, room, game tick). No DOM; unit-tested.
- `src/ui/` — canvas rendering for the room and the circuit editor, plus theme.
  `geometry.ts` puts every part and pin on a 10-unit grid; `router.ts` routes wires around parts
  with grid A* (turns, hugging parts and sharing tracks with other wires all cost extra).
- `src/levels.ts` — level maps and text. Legend: `#` wall, `.` floor, `R` start, `G` goal, `P` plate, `D` door, `M` marker.
