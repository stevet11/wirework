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
