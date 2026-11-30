// Relic hunting (the user's choice, 2026-11-30). On worlds with relics, a battle in which at
// least 5% of the village's population fought may find one: the chance grows through the
// day, starts over after the first find and at midnight, and a player finds at most 2 a day
// (the game's rules, screen=relic_system&mode=help). Druid's raids are a lekki or two, far
// too small, so while fewer are found today one attack at a time is made big enough.
import { populationOf, type Command, type RelicHunt, type WorldConfig } from '@druid/shared';
import type { TreasuryRelic } from '../automation/game-pages';
import { polishDay } from '../util/polish-time';

/** The most relics a player can find in a day. */
export const RELICS_PER_DAY = 2;

/**
 * The population an attack needs for a chance at a relic: 5% of the village's, as the game
 * counts it now (buildings and troops; the user's choice over the farm's maximum).
 */
export function relicPopulation(population: number): number {
  return Math.ceil((population * 5) / 100);
}

/**
 * The relics the player found on a Polish day, as the treasury lists them. One taken with a
 * conquered village waits there first, and its finder is someone else's. One made of three
 * on the day counts too, as the game names its maker the finder.
 */
export function relicsFoundOn(
  relics: readonly TreasuryRelic[],
  playerId: number,
  day: string,
): number {
  return relics.filter(
    (relic) =>
      !relic.waiting &&
      relic.discoveredBy === playerId &&
      polishDay(Date.parse(relic.acquiredAt)) === day,
  ).length;
}

/** Where relic hunting stands for the village now. */
export function relicHunt({
  found,
  population,
  commands,
  config,
  now,
}: {
  found: number;
  population: number;
  /** The village's troop movements. */
  commands: readonly Command[];
  config: WorldConfig;
  now: Date;
}): RelicHunt {
  const needed = relicPopulation(population);
  const onTheWay = commands.some(
    (command) =>
      command.type === 'attack' &&
      Date.parse(command.arrivesAt) > now.getTime() &&
      populationOf(command.units, config) >= needed,
  );
  return { found, limit: RELICS_PER_DAY, population, needed, onTheWay };
}
