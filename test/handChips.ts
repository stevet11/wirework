// Reference chips and circuits for the chip levels, shared by the tests.
import {
  addChip, addPart, connect, countParts, newCircuit, portId,
  type ChipDef, type Circuit, type Comp, type Dir, type PinRef,
} from '../src/sim/circuit';
import { counterRef, rightHandRef } from '../src/workshop';

export const R: Record<Dir, Dir> = { N: 'E', E: 'S', S: 'W', W: 'N' };
export const L: Record<Dir, Dir> = { N: 'W', E: 'N', S: 'E', W: 'S' };
export const B: Record<Dir, Dir> = { N: 'S', E: 'W', S: 'N', W: 'E' };
/** Mirror east and west: a right hand in the mirror is a left hand in the room. */
export const MIRROR: Record<Dir, Dir> = { N: 'N', S: 'S', E: 'W', W: 'E' };
export const DIRS: Dir[] = ['N', 'E', 'S', 'W'];

export const rightHandSide = (): ChipDef => rightHandRef('rh-side');
export const counterChip = (): ChipDef => counterRef('counter');

/** Counts gaps on the south side to turn south, then gaps on the east side to turn east. */
export function countGapsSolution(): Circuit {
  const c = newCircuit();
  const pw = addPart(c, 'battery', 0, 0);
  const c1 = addChip(c, 'counter', 0, 0), c2 = addChip(c, 'counter', 0, 0);
  const out = (comp: Comp, p = 0): PinRef => ({ c: comp.id, p });
  connect(c, { c: portId(c, 'bumpS'), p: 0 }, { c: c1.id, p: 0 });
  connect(c, out(pw), { c: c1.id, p: 1 });
  connect(c, { c: portId(c, 'bumpE'), p: 0 }, { c: c2.id, p: 0 });
  connect(c, out(c1, 2), { c: c2.id, p: 1 });
  // m: counted three south gaps but not yet two east gaps = "going down the shaft"
  const n2 = addPart(c, 'not', 0, 0), m = addPart(c, 'and', 0, 0);
  connect(c, out(c2, 1), { c: n2.id, p: 0 });
  connect(c, out(c1, 2), { c: m.id, p: 0 });
  connect(c, out(n2), { c: m.id, p: 1 });
  const nS = addPart(c, 'not', 0, 0), thrS = addPart(c, 'and', 0, 0);
  connect(c, { c: portId(c, 'bumpS'), p: 0 }, { c: nS.id, p: 0 });
  connect(c, out(m), { c: thrS.id, p: 0 });
  connect(c, out(nS), { c: thrS.id, p: 1 });
  connect(c, out(thrS), { c: portId(c, 'thrS'), p: 0 });
  const orE = addPart(c, 'or', 0, 0), thrE = addPart(c, 'not', 0, 0);
  connect(c, out(m), { c: orE.id, p: 0 });
  connect(c, { c: portId(c, 'bumpE'), p: 0 }, { c: orE.id, p: 1 });
  connect(c, out(orE), { c: thrE.id, p: 0 });
  connect(c, out(thrE), { c: portId(c, 'thrE'), p: 0 });
  return c;
}

/**
 * Four right-hand chips. 'left' mirrors east and west so they follow the left
 * wall; 'switch' mirrors only once the robot has stepped on a marker (FLOOR),
 * using the heading the chips already remember (north or south survives a mirror).
 */
export function handSolution(mode: 'right' | 'left' | 'switch'): Circuit {
  const c = newCircuit();
  const chip: Record<string, number> = {};
  for (const d of DIRS) chip[d] = addChip(c, 'rh-side', 0, 0).id;
  const power = addPart(c, 'battery', 0, 0), dly = addPart(c, 'delay', 0, 0);
  const first = addPart(c, 'not', 0, 0), start = addPart(c, 'or', 0, 0);
  connect(c, { c: power.id, p: 0 }, { c: dly.id, p: 0 });
  connect(c, { c: dly.id, p: 0 }, { c: first.id, p: 0 });

  const out = (comp: { id: number }): PinRef => ({ c: comp.id, p: 0 });
  let sel: { id: number } | null = null, notSel: { id: number } | null = null;
  const mux = (a0: PinRef, a1: PinRef): PinRef => { // sel ? a1 : a0
    const x = addPart(c, 'and', 0, 0), y = addPart(c, 'and', 0, 0), o = addPart(c, 'or', 0, 0);
    connect(c, a0, { c: x.id, p: 0 }); connect(c, out(notSel!), { c: x.id, p: 1 });
    connect(c, a1, { c: y.id, p: 0 }); connect(c, out(sel!), { c: y.id, p: 1 });
    connect(c, out(x), { c: o.id, p: 0 }); connect(c, out(y), { c: o.id, p: 1 });
    return out(o);
  };
  if (mode === 'switch') {
    const latch = addPart(c, 'latch', 0, 0);
    connect(c, { c: portId(c, 'floor'), p: 0 }, { c: latch.id, p: 0 });
    sel = latch;
    notSel = addPart(c, 'not', 0, 0);
    connect(c, out(latch), { c: notSel.id, p: 0 });
  }
  const bump = (d: Dir): PinRef => {
    const real = (x: Dir): PinRef => ({ c: portId(c, `bump${x}`), p: 0 });
    if (mode === 'right' || d === 'N' || d === 'S') return real(d);
    if (mode === 'left') return real(MIRROR[d]);
    return mux(real(d), real(MIRROR[d]));
  };
  const bumps = Object.fromEntries(DIRS.map((d) => [d, bump(d)])) as Record<Dir, PinRef>;
  const heading = (d: Dir): PinRef => ({ c: chip[d], p: 1 });
  // The pretend first heading goes to the chip whose first move is east (in the mirror, for 'left').
  const first1: Dir = mode === 'left' ? 'W' : 'E';
  for (const d of DIRS) {
    const to = (p: number) => ({ c: chip[d], p });
    if (d === first1) {
      connect(c, heading(L[d]), { c: start.id, p: 0 });
      connect(c, out(first), { c: start.id, p: 1 });
      connect(c, out(start), to(0));
    } else {
      connect(c, heading(L[d]), to(0));
    }
    connect(c, heading(R[d]), to(1));
    connect(c, heading(B[d]), to(2));
    connect(c, bumps[d], to(3));
    connect(c, bumps[R[d]], to(4));
    connect(c, bumps[B[d]], to(5));
    connect(c, bumps[L[d]], to(6));
  }
  const thrust = (d: Dir): PinRef => ({ c: chip[d], p: 0 });
  for (const d of DIRS) {
    const src = mode === 'right' || d === 'N' || d === 'S' ? thrust(d)
      : mode === 'left' ? thrust(MIRROR[d])
      : mux(thrust(d), thrust(MIRROR[d]));
    connect(c, src, { c: portId(c, `thr${d}`), p: 0 });
  }
  return c;
}

/** Parts a player would count: everything except the robot's fixed ports. */
/** Par count: chips count as the parts inside them (the chips must be in the library). */
export const partsIn = (c: Circuit) => countParts(c.comps);
