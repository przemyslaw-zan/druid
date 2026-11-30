// Attacks on players' villages (those of the players the user whitelists): the game's points
// rule while the world is young, morale, and the smallest attack. All checked in the game on
// 2026-11-30: pl236's settings page says "Max stosunek ataku (atakujący:obrońca) 10:1 przez
// pierwsze 60 dni" and "Ograniczenie straszaków 1% punktów wioski"; the game refused an attack
// on a player of 36 points from one of about 530, an attack on one of 66 showed morale 63%,
// and one lekki on a player from a village of 539 points was refused: "Grupa atakująca musi
// się składać z co najmniej 5 mieszkańców. Próbujesz wysłać 4 mieszkańców."
import type { WorldConfig } from '@druid/shared';

/**
 * Whether the points rule keeps an attacker with `own` points from a player with `target`
 * now: the attacker may have at most `ratio` times the defender's points while it holds.
 */
export function outOfRange(
  rule: WorldConfig['attackRatio'],
  own: number,
  target: number,
  now: Date,
): boolean {
  if (!rule || (rule.until !== null && Date.parse(rule.until) <= now.getTime())) return false;
  return own > rule.ratio * target;
}

/**
 * Morale against a player before the game has shown it: the classic rule from the points,
 * 3 × theirs ÷ ours + 30%, at most 100%. pl236's morale counts time as well and
 * showed 63% where this gives 67%, so the game's own figure takes over once seen.
 */
export function estimatedMorale(own: number, target: number): number {
  if (own <= 0) return 1;
  return Math.min(1, (3 * target) / own + 0.3);
}

/**
 * The population an attack on a player's village must have at least, sent from a village of
 * `points`: `fakeLimit` percent of them. The game asked 5 of 5.39, so it doesn't round up;
 * rounding to the nearest asks no less than it, whether it rounds down or to the nearest.
 * 0 where the world has no such limit, or the village's points aren't read yet.
 */
export function smallestPlayerAttack(fakeLimit: number, points: number | null): number {
  if (fakeLimit <= 0 || points === null) return 0;
  return Math.round((points * fakeLimit) / 100);
}
