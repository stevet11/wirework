// Board layout: part sizes and pin positions. Everything lands on a 10-unit
// grid (parts snap to it, half-sizes and pin spacing are multiples of it) so
// the wire router can work on whole cells.
import { EDIT_PIN_X, EDIT_PIN_Y } from '../sim/chips';
import { defOf, isEdgePin, isPort, PORT_LAYOUT, type Comp, type Dir, type Kind } from '../sim/circuit';

export const BOARD = { w: 760, h: 520 };
export const CELL = 10;
const PIN_SPACING = 20;

/** The dashed "robot shell" area that movable parts live inside. */
export const SHELL = { x0: 120, y0: 60, x1: 640, y1: 460 };

export type IO = 'in' | 'out';
export interface Pin { comp: Comp; io: IO; p: number; x: number; y: number; dx: number; dy: number }

/** Direction a port's pin points: inward from the edge it hugs. */
export const NORMAL: Record<Dir, [number, number]> = { N: [0, 1], S: [0, -1], W: [1, 0], E: [-1, 0] };

/** Anything with a kind (and, for chips, a chip id) can be measured. */
export type Shape = { kind: Kind; chip?: string };

export function size(c: Shape): { w: number; h: number } {
  const kind = c.kind;
  if (isPort(kind)) return { w: 100, h: 36 };
  if (isEdgePin(kind)) return { w: 100, h: 26 };
  if (kind === 'chip') {
    const d = defOf(c);
    const n = Math.max(d.inputs.length, d.outputs.length, 1);
    return { w: 100, h: n * PIN_SPACING + 20 };
  }
  switch (kind) {
    case 'latch': return { w: 80, h: 64 };
    case 'not': return { w: 60, h: 40 };
    case 'battery': case 'clock': case 'switch': case 'delay': return { w: 80, h: 40 };
    default: return { w: 80, h: 52 };
  }
}


export function pinsOf(comp: Comp): Pin[] {
  const def = defOf(comp);
  const { w, h } = size(comp);
  if (isPort(comp.kind)) {
    const [nx, ny] = NORMAL[PORT_LAYOUT[comp.kind].side];
    const ext = nx !== 0 ? w / 2 : h / 2;
    const io: IO = def.inputs.length ? 'in' : 'out';
    return [{ comp, io, p: 0, x: comp.x + nx * ext, y: comp.y + ny * ext, dx: nx, dy: ny }];
  }
  const spread = (n: number, i: number) => (i - (n - 1) / 2) * PIN_SPACING;
  const pins: Pin[] = [];
  def.inputs.forEach((_, i) =>
    pins.push({ comp, io: 'in', p: i, x: comp.x - w / 2, y: comp.y + spread(def.inputs.length, i), dx: -1, dy: 0 }));
  def.outputs.forEach((_, i) =>
    pins.push({ comp, io: 'out', p: i, x: comp.x + w / 2, y: comp.y + spread(def.outputs.length, i), dx: 1, dy: 0 }));
  return pins;
}

/** Snaps a part's centre to the grid and keeps it inside the shell. */
export function clampPos(c: Shape, x: number, y: number): [number, number] {
  // A chip's own pins slide along the edge of the board.
  if (isEdgePin(c.kind)) {
    const sy = Math.round(y / CELL) * CELL;
    return [EDIT_PIN_X[c.kind], Math.max(EDIT_PIN_Y.min, Math.min(EDIT_PIN_Y.max, sy))];
  }
  const { w, h } = size(c);
  const up = (v: number) => Math.ceil(v / CELL) * CELL;
  const down = (v: number) => Math.floor(v / CELL) * CELL;
  const sx = Math.round(x / CELL) * CELL, sy = Math.round(y / CELL) * CELL;
  return [
    Math.max(up(SHELL.x0 + 20 + w / 2), Math.min(down(SHELL.x1 - 20 - w / 2), sx)),
    Math.max(up(SHELL.y0 + 20 + h / 2), Math.min(down(SHELL.y1 - 20 - h / 2), sy)),
  ];
}
