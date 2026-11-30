import { describe, expect, it } from 'vitest';
import { estimatedMorale, outOfRange, smallestPlayerAttack } from './players';

const RULE = { ratio: 10, until: '2027-01-24T11:00:00.000Z' };
const NOW = new Date('2026-11-30T12:00:00.000Z');

describe('outOfRange', () => {
  it('keeps the account from players with less than a tenth of its points while it holds', () => {
    // From about 530: the game refused one of 36; one of 66 is within reach until 661.
    expect(outOfRange(RULE, 530, 36, NOW)).toBe(true);
    expect(outOfRange(RULE, 530, 66, NOW)).toBe(false);
    expect(outOfRange(RULE, 660, 66, NOW)).toBe(false);
    expect(outOfRange(RULE, 661, 66, NOW)).toBe(true);
  });

  it('lets the account attack anyone once it ends, or where the world has no such rule', () => {
    expect(outOfRange(RULE, 530, 36, new Date('2027-01-24T11:00:00.000Z'))).toBe(false);
    expect(outOfRange(null, 530, 36, NOW)).toBe(false);
    // Not knowing when the world started, it holds.
    expect(outOfRange({ ratio: 10, until: null }, 530, 36, NOW)).toBe(true);
  });
});

describe('estimatedMorale', () => {
  it('is three times their points over ours, and 30%, at most 100%', () => {
    expect(estimatedMorale(533, 66)).toBeCloseTo(0.6715, 4);
    expect(estimatedMorale(500, 1000)).toBe(1);
    // Never below 30%.
    expect(estimatedMorale(5000, 10)).toBeCloseTo(0.306, 4);
  });
});

describe('smallestPlayerAttack', () => {
  it('is the world’s share of the attacking village’s points, as the game counts it', () => {
    // From 539 points the game asked at least 5 of an attack on a player.
    expect(smallestPlayerAttack(1, 539)).toBe(5);
    expect(smallestPlayerAttack(1, 1260)).toBe(13);
    expect(smallestPlayerAttack(2.5, 1000)).toBe(25);
  });

  it('asks nothing where the world has no such limit, or the points aren’t read yet', () => {
    expect(smallestPlayerAttack(0, 539)).toBe(0);
    expect(smallestPlayerAttack(1, null)).toBe(0);
  });
});
