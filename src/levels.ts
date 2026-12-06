import type { LevelDef } from './sim/world';

export const LEVELS: LevelDef[] = [
  {
    id: 'power-up',
    par: 1,
    name: 'Power Up',
    brief:
      'The robot only moves when one of its thrusters gets a signal. Drag POWER onto the board, ' +
      'wire it into THRUST E, then press Run.',
    hint: 'To make a wire, drag from a part’s output (its right side) to an input. Wires carry signal from left to right.',
    map: [
      '###########',
      '#R.......G#',
      '###########',
    ],
  },
  {
    id: 'the-corner',
    par: 1,
    name: 'The Corner',
    brief:
      'A bump sensor is on whenever a wall is right next to the robot. Only one thruster may fire ' +
      'at a time: if east and south fire together, the robot stalls. Go east, then turn south at the wall.',
    hint: 'Wire BUMP E into THRUST S. For east, run BUMP E through a NOT gate into THRUST E.',
    map: [
      '#########',
      '#R......#',
      '#######.#',
      '#######.#',
      '#######G#',
      '#########',
    ],
  },
  {
    id: 'round-trip',
    par: 1,
    name: 'Round Trip',
    brief:
      'Standing on the blue plate opens the door. A sensor only reports what is true right now, ' +
      'so the robot needs a LATCH to remember that it has already reached the far wall.',
    hint: 'BUMP E → latch S. Then Q → THRUST W and Q̄ → THRUST E.',
    map: [
      '###########',
      '#G.D..R..P#',
      '###########',
    ],
  },
  {
    id: 'mark-the-spot',
    par: 1,
    name: 'Mark the Spot',
    brief:
      'The FLOOR sensor is on while the robot stands on an amber marker. Turn north at the marker, ' +
      'and keep going north after the robot steps off it.',
    hint: 'FLOOR → latch S. Q̄ drives east and Q drives north.',
    map: [
      '#############',
      '#####G#######',
      '#####.#######',
      '#####.#######',
      '#R...M......#',
      '#############',
    ],
  },
  {
    id: 'switchback',
    par: 3,
    name: 'Switchback',
    brief:
      'East to the wall, north up the shaft, then west to the exit. Careful: BUMP N is already on ' +
      'at the start.',
    hint:
      'One latch remembers “reached the east wall”. A second latch, set by BUMP N AND the first ' +
      'latch, remembers “reached the top”.',
    map: [
      '##########',
      '#G.......#',
      '########.#',
      '########.#',
      '#R.......#',
      '##########',
    ],
  },
  {
    id: 'fork',
    par: 2,
    name: 'Fork in the Road',
    brief:
      'Some turns are marked on the floor and some end at a wall. Turn south at either one; ' +
      'otherwise keep heading east. The dead ends punish robots that miss a turn.',
    hint: 'OR combines BUMP E and FLOOR. Send the OR into THRUST S, and a NOT of it into THRUST E.',
    map: [
      '################',
      '#R...M..########',
      '#####.##########',
      '#####.....######',
      '#########...M..#',
      '############.###',
      '############..G#',
      '################',
    ],
  },
  {
    id: 'crossroads',
    par: 4,
    name: 'Crossroads',
    brief:
      'A wall ahead means turn south, and so does a marker. But a marker right in front of a ' +
      'wall means the way is north. Otherwise keep heading east.',
    hint:
      'XOR is on when exactly one input is on: BUMP E XOR FLOOR drives south, and BUMP E AND ' +
      'FLOOR drives north. East runs when neither is on.',
    map: [
      '################',
      '#R..############',
      '###...M..#######',
      '######.##....###',
      '######...M##.G##',
      '################',
    ],
  },
  {
    id: 'ping-pong',
    par: 1,
    name: 'Ping Pong',
    brief:
      'The door ahead is shut and the plate is behind you. Bounce off the door, run back to ' +
      'the plate, then head east again through the open door.',
    hint: 'A latch has two inputs. BUMP E sets it (Q drives west) and BUMP W resets it (Q̄ drives east).',
    map: [
      '##############',
      '#P.....R...DG#',
      '##############',
    ],
  },
  {
    id: 'clockwork',
    par: 2,
    name: 'Clockwork',
    brief:
      'This exit is out in the open, with no walls to steer by. A CLOCK switches on and off by ' +
      'itself. Use it to zig-zag there.',
    hint: 'CLOCK → THRUST E, and CLOCK through a NOT → THRUST N.',
    map: [
      '###########',
      '#.........#',
      '#.#.......#',
      '#......G..#',
      '#.........#',
      '#.........#',
      '#.........#',
      '#.....#...#',
      '#R........#',
      '###########',
    ],
  },
  {
    id: 'gatekeeper',
    par: 4,
    name: 'Gatekeeper',
    brief:
      'The door above the marker only opens once the robot has stood on the plate at the far end. ' +
      'Go east to the plate, then come back and take the door.',
    hint:
      'Latch 1 remembers the plate (set by BUMP E). Latch 2 is set by FLOOR AND latch 1 and ' +
      'drives north. West is latch 1 AND NOT latch 2.',
    map: [
      '#############',
      '#####G#######',
      '#####D#######',
      '#R...M.....P#',
      '#############',
    ],
  },
  {
    id: 'count-to-two',
    par: 6,
    name: 'Count to Two',
    brief: 'The first marker is a dead end. Turn north at the second one.',
    hint:
      'Use three latches as a counter: “saw a marker”, then “stepped off it” (latch 1 AND NOT ' +
      'FLOOR), then “on the next marker” (latch 2 AND FLOOR), which drives north.',
    map: [
      '#############',
      '########G####',
      '########.####',
      '#R..M...M...#',
      '#############',
    ],
  },
  {
    id: 'spiral',
    par: 7,
    name: 'Spiral',
    brief:
      'East, south, west, then north to the exit. Each wall should trigger the next turn, but ' +
      'only once its turn has come.',
    hint:
      'Chain three latches: each one is set by its own bump sensor AND the previous latch. A ' +
      'thruster fires while its leg’s latch is on and the next one isn’t.',
    map: [
      '##########',
      '#R.......#',
      '########.#',
      '#G######.#',
      '#.######.#',
      '#.######.#',
      '#........#',
      '##########',
    ],
  },
  {
    id: 'echo',
    par: 2,
    name: 'Echo',
    brief:
      'Meet DELAY: it outputs what its input was one tick ago. The exit is north of the tile just ' +
      'past the marker. Every other opening is a dead end.',
    hint: 'FLOOR → DELAY → THRUST N, and the DELAY through a NOT → THRUST E.',
    map: [
      '#############',
      '##.##G#.##.##',
      '#R..M.......#',
      '#############',
    ],
  },
  {
    id: 'wall-follower',
    par: 12,
    name: 'Wall Follower',
    brief:
      'A winding corridor with turns in every direction. Rule: move toward any open side except ' +
      'the one you just came from. DELAY can remember which way you came.',
    hint:
      'For each direction: thrust = NOT (its BUMP OR a DELAY of the opposite thrust). Feed each ' +
      'thrust signal into its own DELAY too. That’s an OR, a NOT and a DELAY per side.',
    map: [
      '############',
      '#R....##...#',
      '#####.##.#.#',
      '##....##.#.#',
      '##.#####.#.#',
      '##.......#.#',
      '##########.#',
      '###G.......#',
      '############',
    ],
  },
  {
    id: 'labyrinth',
    par: 48,
    name: 'Labyrinth',
    brief:
      'A real maze, with branches and dead ends. Keep your right hand on the wall: turn right ' +
      'if you can, else go straight, else left, else back. Build the logic for one direction, ' +
      'then select it and make it a chip you can use four times.',
    hint:
      'Remember your heading with DELAYs of the thrusters. Thrust d if d is open and: heading is ' +
      'left of d; or heading is d and right of d is blocked; or heading is right of d and right ' +
      'and behind are blocked; or heading is behind d and every other side is blocked. Start ' +
      'with NOT(DELAY(POWER)), which is on for the first tick only, as a pretend heading of north. ' +
      'Stuck? The Workshop lessons “Which way?” and “Right hand” build this chip step by step.',
    map: [
      '###############',
      '#R..#.....#...#',
      '###.#.#.#.#.###',
      '#.#.#.#.#.#...#',
      '#.#.#.#.#.###.#',
      '#...#.#.#.....#',
      '#.#####.#####.#',
      '#...#...#.#...#',
      '###.#.###.#.###',
      '#.....#......G#',
      '###############',
    ],
  },
  {
    id: 'left-handed',
    par: 48,
    name: 'Left-Handed',
    brief:
      'Another maze, but this time the right hand goes in circles around an island of wall. ' +
      'Keep your left hand on the wall instead. You already have a right-hand chip. Can it ' +
      'work for a left hand too?',
    hint:
      'A left hand is a right hand in a mirror. Swap east and west: feed each chip the opposite ' +
      'bump sensor and send its thrust to the opposite thruster. Chips for N and S stay as they ' +
      'are. The first move is east, which is west in the mirror, so give the pretend start heading ' +
      'to the chip for west.',
    map: [
      '###############',
      '#R......#.....#',
      '#.#.#.#.###.#.#',
      '#.#.#.#...#.#.#',
      '#.###.###.#.#.#',
      '#...#.#.#.#...#',
      '###.#.#.#.#.###',
      '#G..#.#.#.#...#',
      '#.#.#.#.#.###.#',
      '#.....#.......#',
      '###############',
    ],
  },
  {
    id: 'two-mazes',
    par: 62,
    name: 'Two Mazes',
    brief:
      'The first half of this maze needs the right hand and the second half needs the left. ' +
      'Walk north or south over the amber marker and the robot has to switch hands. A LATCH can ' +
      'remember that it did.',
    hint:
      'Build the mirror from the last level, but let the FLOOR sensor (through a LATCH) choose ' +
      'whether east and west are swapped: for each swapped signal, pick one of two sources with ' +
      'AND, AND, OR and a NOT. The chips’ memory of heading N or S survives the mirror, which is ' +
      'why the marker sits in a vertical corridor.',
    map: [
      '#########################',
      '#R....#.................#',
      '#####.#M#####G#.###.#####',
      '#.#...#.....#.#.........#',
      '#.#.#.#.#.#.#.#######.#.#',
      '#.#.#.....#.#.#.........#',
      '#.#.#.#####.#.#.###.#.#.#',
      '#...#...#...#...#.#...#.#',
      '#.#####.#.#.#####.#####.#',
      '#.......................#',
      '#########################',
    ],
  },
  {
    id: 'count-gaps',
    par: 29,
    name: 'Count the Gaps',
    brief:
      'Walk east and turn south at the third opening in the south wall. Then walk south and turn ' +
      'east at the second opening on the east side. Counting takes memory: build a counter once, ' +
      'make it a chip, and use it twice.',
    hint:
      'A gap is a bump sensor turning off: NOT(bump) AND DELAY(bump) is on for one tick. Latch 1 ' +
      'is set by that pulse. Latch 2 is set by the pulse AND (latch 1 was already on, via a ' +
      'DELAY, so one pulse cannot set both). Same for latch 3. For the second count, only count ' +
      'once the first one is done. The Workshop has a Counter lesson that builds this chip.',
    map: [
      '################',
      '#R.............#',
      '###.##.##.##.###',
      '###.##.##.##.###',
      '#########...####',
      '#########.######',
      '#########.....G#',
      '#########.######',
      '#########...####',
      '################',
    ],
  },
  {
    id: 'sandbox',
    name: 'Sandbox',
    sandbox: true,
    brief: 'There’s no goal here. Play with clocks, switches and odd circuits and see what the robot does.',
    hint: 'A CLOCK into THRUST E with a NOT-ed copy into THRUST W makes the robot pace back and forth.',
    map: [
      '##############',
      '#R...........#',
      '#.####...M...#',
      '#.#..#.......#',
      '#....D...##..#',
      '#.#..#...##..#',
      '#.####.......#',
      '#..M......P..#',
      '##############',
    ],
  },
];
