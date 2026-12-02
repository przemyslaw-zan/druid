// Relic hunting (the user's choice, 2026-11-30). On worlds with relics, a battle in which at
// least 5% of the village's population fought may find one: the chance grows through the
// day, starts over after the first find and at midnight, and a player finds at most 2 a day
// (the game's rules, screen=relic_system&mode=help). Druid's raids are a lekki or two, far
// too small, so while fewer are found today one attack at a time is made big enough.
import {
  populationOf,
  type Command,
  type RelicFind,
  type RelicHunt,
  type Report,
  type WorldConfig,
} from '@druid/shared';
import type { TreasuryRelic } from '../automation/game-pages';
import { nextPolishDay, polishDay, polishMidnight } from '../util/polish-time';
import type { GameStore, PopulationReading, RelicFound } from './game-store';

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
  tries,
}: {
  found: number;
  population: number;
  /** The village's troop movements. */
  commands: readonly Command[];
  config: WorldConfig;
  now: Date;
  /** Today's tries so far (see relicTriesToday). */
  tries: RelicHunt['tries'];
}): RelicHunt {
  const needed = relicPopulation(population);
  const onTheWay = commands.some(
    (command) =>
      command.type === 'attack' &&
      Date.parse(command.arrivesAt) > now.getTime() &&
      populationOf(command.units, config) >= needed,
  );
  return { found, limit: RELICS_PER_DAY, population, needed, onTheWay, tries };
}

/** How far a relic's time, in whole seconds, may be from its battle's to be found in it. */
const SAME_BATTLE_MS = 2_000;

/** A battle of one of the account's attacks. */
interface Battle {
  at: number;
  villageId: number;
  /** The population of the army that fought. */
  army: number;
}

/** One Polish day of relic hunting. */
export interface RelicDay {
  /** The relics found in the account's attacks, oldest first. */
  finds: RelicFind[];
  /** The tries after the day's last find, or since midnight. */
  tries: RelicHunt['tries'];
}

/**
 * Counts one Polish day's tries: the battles of the account's attacks with a chance at a
 * relic, which starts over at midnight and at the day's first find. A relic was found in
 * the battle the treasury gives its time, to the second, and that battle had a chance
 * whatever the population says. A relic that matches none of the attacks (made of three,
 * found in defence, taken with a village) is left out, and doesn't start the chance over.
 */
export function relicDay({
  start,
  relics,
  reports,
  populations,
  config,
}: {
  /** The day's midnight. */
  start: number;
  /** The relics the player got that day. */
  relics: readonly RelicFound[];
  /** The reports on the account's attacks that day, read so far. */
  reports: readonly Report[];
  /** Each village's population as read, from the last reading before the day on. */
  populations: ReadonlyMap<number, readonly PopulationReading[]>;
  config: WorldConfig;
}): RelicDay {
  const battles: Battle[] = reports
    .map((report) => ({
      at: Date.parse(report.at),
      villageId: report.from.id,
      army: populationOf(report.sent, config),
    }))
    .sort((a, b) => a.at - b.at);
  /** The battles with a chance after `from` and before `to`; null if one can't be told. */
  const chances = (from: number, to: number): number | null => {
    let count = 0;
    for (const battle of battles) {
      if (battle.at <= from || battle.at >= to) continue;
      const chance = hadChance(battle, populations);
      if (chance === undefined) return null;
      if (chance) count++;
    }
    return count;
  };

  const finds: RelicFind[] = [];
  let from = start;
  const byTime = [...relics].sort((a, b) => Date.parse(a.acquiredAt) - Date.parse(b.acquiredAt));
  for (const relic of byTime) {
    const battle = battleOf(relic, battles);
    if (!battle || battle.at <= from) continue;
    const before = chances(from, battle.at);
    finds.push({
      name: relic.name,
      at: new Date(battle.at).toISOString(),
      tries: before === null ? null : before + 1,
    });
    from = battle.at;
  }
  const count = chances(from, Infinity);
  return {
    finds,
    tries: count === null ? null : { count, sinceFind: finds.length > 0 },
  };
}

/**
 * Whether a battle had a chance at a relic: at least 5% of its village's population fought,
 * as Druid last read the population before the battle. Undefined when it hadn't yet.
 */
function hadChance(
  battle: Battle,
  populations: ReadonlyMap<number, readonly PopulationReading[]>,
): boolean | undefined {
  let population: number | undefined;
  for (const reading of populations.get(battle.villageId) ?? []) {
    if (reading.at > battle.at) break;
    population = reading.population;
  }
  return population === undefined ? undefined : battle.army >= relicPopulation(population);
}

/**
 * The battle a relic was found in. The treasury gives its time to the second and the
 * report to the millisecond: the battle within that second, or failing that the nearest
 * one close by.
 */
function battleOf(relic: RelicFound, battles: readonly Battle[]): Battle | undefined {
  const at = Date.parse(relic.acquiredAt);
  const near = battles.filter((battle) => Math.abs(battle.at - at) < SAME_BATTLE_MS);
  return (
    near.find((battle) => battle.at >= at && battle.at < at + 1000) ??
    near.sort((a, b) => Math.abs(a.at - at) - Math.abs(b.at - at))[0]
  );
}

/**
 * The relics the account found in its attacks from `since` on, newest first, each with the
 * tries it took, from what the world's store has.
 */
export function relicFindsOf(store: GameStore, username: string, since: number): RelicFind[] {
  const days = new Map<string, RelicFound[]>();
  for (const relic of store.relicFinds(username, since)) {
    const day = polishDay(Date.parse(relic.acquiredAt));
    days.set(day, [...(days.get(day) ?? []), relic]);
  }
  return [...days]
    .flatMap(([day, relics]) => storedDay(store, username, day, relics)?.finds ?? [])
    .reverse();
}

/** Today's tries so far, from what the world's store has (see RelicHunt.tries). */
export function relicTriesToday(store: GameStore, username: string, now: Date): RelicHunt['tries'] {
  const day = polishDay(now.getTime());
  const relics = store.relicFinds(username, polishMidnight(day));
  return storedDay(store, username, day, relics)?.tries ?? null;
}

function storedDay(
  store: GameStore,
  username: string,
  day: string,
  relics: readonly RelicFound[],
): RelicDay | undefined {
  const read = store.lastRead(username);
  const config = store.worldConfig();
  if (!read || !config) return undefined;
  const villages = store.villagesOf(read.playerId).map((own) => own.village.id);
  const start = polishMidnight(day);
  return relicDay({
    start,
    relics,
    reports: store.reportsFrom(villages, start, polishMidnight(nextPolishDay(day))),
    populations: store.populations(villages, start),
    config,
  });
}
