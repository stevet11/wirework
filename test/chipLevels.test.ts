import { describe, expect, it } from 'vitest';
import { LEVELS } from '../src/levels';
import { setChips, type Circuit } from '../src/sim/circuit';
import { Game } from '../src/sim/game';
import { counterChip, countGapsSolution, handSolution, partsIn, rightHandSide } from './handChips';

function play(id: string, c: Circuit, max = 700) {
  const level = LEVELS.find((l) => l.id === id)!;
  const g = new Game(level, c);
  while (!g.world.won && g.ticks < max) g.tick();
  return { g, level };
}

describe('levels that use chips', () => {
  it('left-handed: the right-hand chips, mirrored, follow the left wall', () => {
    setChips([rightHandSide()]);
    const { g, level } = play('left-handed', handSolution('left'));
    expect(g.world.won, `ended at ${g.world.x},${g.world.y}`).toBe(true);
    expect(partsIn(handSolution('left'))).toBeLessThanOrEqual(level.par!);
  });

  it('left-handed: the plain right hand circles forever', () => {
    setChips([rightHandSide()]);
    expect(play('left-handed', handSolution('right')).g.world.won).toBe(false);
  });

  it('two-mazes: switching hands at the marker solves it, either hand alone does not', () => {
    setChips([rightHandSide()]);
    const { g, level } = play('two-mazes', handSolution('switch'));
    expect(g.world.won, `ended at ${g.world.x},${g.world.y} after ${g.ticks}`).toBe(true);
    expect(partsIn(handSolution('switch'))).toBeLessThanOrEqual(level.par!);
    expect(play('two-mazes', handSolution('right')).g.world.won).toBe(false);
    expect(play('two-mazes', handSolution('left')).g.world.won).toBe(false);
  });

  it('count-gaps: two counter chips turn at the third and then the second gap', () => {
    setChips([counterChip()]);
    const { g, level } = play('count-gaps', countGapsSolution());
    expect(g.world.won, `ended at ${g.world.x},${g.world.y} (${g.world.last})`).toBe(true);
    expect(partsIn(countGapsSolution())).toBeLessThanOrEqual(level.par!);
  });
});
