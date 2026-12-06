# Wirework

A puzzle game about wiring logic circuits inside a small robot. You never steer it yourself:
you build its brain from sensors, gates and latches, then watch it find the exit.

Play it in your browser: https://stevet11.github.io/wirework/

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
- 18 puzzle levels plus a sandbox. They cover NOT, latches, the floor sensor, AND, OR, XOR, latch reset, the clock, counting with latches, chains of latches, DELAY, a wall follower, and four chip levels: a right-hand-rule maze, a left-handed maze (a right hand in a mirror), two mazes in a row that need both hands, and a counter chip.
- Latches react only after the rest of the circuit has settled for the tick, so a stale pulse from the previous tick can't flicker through a gate and set one.
- DELAY outputs what its input was on the previous tick. It only advances on real ticks, never when the board is re-evaluated after an edit.
- Each level has a **par**: a target part count. Solve it in par or fewer parts to earn a ★. A chip counts as all
  the parts inside it, so a ★ means a lean circuit.
- Level 1 has a three-step guided tutorial that moves forward as you play. You can skip it, and it doesn't come back once you skip or finish it.
- Sound is generated with Web Audio (no audio files). Reduced-motion settings turn off the win confetti.

Your working circuit for each level is autosaved in localStorage.

## Workshop

**Workshop** (top bar) is a set of short lessons that each build one small chip, from a mux to an adder, a toggle switch and a counter to the
right-hand-rule chip, so the big chip levels aren't a leap. A lesson opens the chip editor on a board with fixed pins,
and the left panel becomes a test table: the inputs for each tick, the answer wanted, and your chip's answer, going green
row by row. You can click inputs to try them by hand, reveal hints one at a time, or use **Show solution** (Undo brings your
own work back). Closing a lesson keeps your work in progress. **Finish** is available once every row matches, and puts the chip
in your chip bar, with a ★ for beating the lesson's part count. The lessons and their reference chips are in `src/workshop.ts`.

## Level editor

**Levels → ＋ New level** opens the editor. Pick a tile (wall, floor, robot start, goal, plate, door, marker) and
paint the map; right-click erases. **Wall in** adds walls around the room, width and height resize it, and
Undo steps back. Give the level a name, a brief and an optional hint and par, or tick **Free play** for a level
with no goal. The editor warns when the goal can't be reached or a door has no plate. **Save & play** adds the
level to the end of the level list (marked "Yours"), where it keeps its own autosaved circuit, saves and best
score; Edit and Delete are there too. **Export** and **Import…** share a level as a `.wirework-level.json` file,
which is validated the same way as circuit files. The format is in `src/customLevels.ts`.

## Bigger boards

The board starts at its original size and grows as you move parts outward (up to about twice as wide and
tall); the east and south robot ports follow its edges, and it shrinks back when you pull parts in.
**Mouse wheel** zooms at the cursor, **middle-drag** or **Alt-drag** pans, and the −, Fit and + buttons under
the board zoom around the centre or show the whole board again. Until you zoom or pan, the board always fits.
While you drag a part near the edge of a zoomed-in view, the view slides along with it.

## Backups

Chips and Workshop progress live in the browser's storage, so they can be lost if you clear it. One file format covers both:

- **Right-click a chip** in the chip bar and choose *Export to file* for that chip (the chips it uses come along), or use the
  download button in the chip bar for every chip.
- The **Workshop** dialog has *Export* and *Import…* for solved lessons, stars and boards in progress, plus the chips they need.
- **Saves → Back up chips & Workshop** writes everything in one file, and **Restore…** reads it back.

Every *Import* button reads any of these files. Importing only adds: chips you already have are reused (a different chip with the
same id is added as a copy), solved lessons stay solved, and a board you are working on is never overwritten.
Files are validated before anything is merged.

## Custom chips

- Drag across empty board space to box-select parts; shift-click adds or removes one. Selected
  parts move together. **Ctrl+D** duplicates the selection.
- **Make chip** (in the toolbar over the selection, or **Ctrl+G**) collapses the selection into one named
  chip. Wires entering the selection become its inputs (A, B, …) and wires leaving it become its
  outputs (1, 2, …), ordered top to bottom.
- **Edit chip** (in the selection toolbar, or double-click a chip) opens its insides as a board: the chip's
  pins are IN parts on the left and OUT parts on the right. Double-click a pin to rename it, drag it up or
  down to reorder, add or delete pins, and click an input to test the chip. **Done** saves, and every use of
  the chip follows its pins. A chip can't contain itself.
- Chips go into a chip bar that works on every level, and chips can contain other chips. **Unpack**
  turns a chip back into editable parts. Right-click a chip in the bar to delete it; that's
  refused while any board, save or other chip still uses it.
- Chips are expanded into their parts before the robot runs, so they behave exactly as the same
  parts wired by hand (DELAY timing included). Par counts every part inside a chip (and inside chips within it),
  so chips save wiring but not parts.

## Saving and loading

**Saves** (top bar, or Ctrl+S) keeps named copies of a level's circuit. Saving under an existing
name replaces it. Loading is one undoable step, and deleting can be undone from the notice that appears.

**Export current** downloads the board as a `.wirework.json` file, and **Import…** loads one back. A file
remembers its level, so importing switches to that level. Files and saves include every custom chip the circuit uses,
so they load on a machine that has never seen those chips. If a file's chip differs from your chip with the same id (you edited it since), it is added as a separate copy so the imported circuit still works. Imported files are validated: damaged
or oversized files are rejected, and missing robot ports are restored. The format is in `src/saves.ts`.

## Layout

- `src/sim/` — pure simulation (circuit evaluator, room, game tick). No DOM; unit-tested.
- `src/ui/` — canvas rendering for the room and the circuit editor, plus theme.
  `geometry.ts` puts every part and pin on a 10-unit grid; `router.ts` routes wires around parts
  with grid A* (turns, hugging parts and sharing tracks with other wires all cost extra).
- `src/sim/chips.ts` — making, unpacking and duplicating; validation of chips from files. Chips are flattened in `circuit.ts`.
- `src/saves.ts` — circuit file format and validation; `src/ui/savesDialog.ts` is its UI.
- `src/progress.ts` — the browser save: loading, upgrading old saves, best results and stars.
- `src/levels.ts` — level maps and text. Legend: `#` wall, `.` floor, `R` start, `G` goal, `P` plate, `D` door, `M` marker.

## License

MIT. See [LICENSE](LICENSE).
