import type {
  Command,
  FarmingSettings,
  FarmPlan,
  OutOfRange,
  OwnVillage,
  UnitCounts,
  UnitLimits,
  VillageEstimate,
  WhitelistedPlayer,
} from '@druid/shared';
import { limitCount } from '@druid/shared';
import type { MapStore } from '../map/map-store';
import type { GameStore } from './game-store';
import { estimatedMorale, outOfRange, smallestPlayerAttack } from './players';
import { relicHunt, relicTriesToday } from './relics';
import { polishDay } from '../util/polish-time';
import {
  buildFarmModel,
  farmPlan,
  predictionsFor,
  regularRaids,
  villageEstimate,
  type FarmModel,
  type PlanInputs,
  type Returning,
} from './plan';

/**
 * How long a village is left out of the plan after the game showed something there the
 * plan didn't expect (a new owner, a refusal): long enough for the map to catch up.
 */
export const REFUSED_FOR_MS = 60 * 60_000;

/** How long the morale the game showed against a player is gone by. */
const MORALE_KEPT_MS = 3 * 24 * 60 * 60_000;

/** How far back the attempts go that tell which villages are farmed regularly. */
const REGULAR_WINDOW_MS = 24 * 60 * 60_000;

/** The world's farming model from everything read in it; undefined before its settings are. */
export function worldModel(store: GameStore): FarmModel | undefined {
  const config = store.worldConfig();
  if (!config) return undefined;
  return buildFarmModel({ config, reports: store.allReports(), commands: store.allCommands() });
}

/** Everything a plan for the account starts from, as Druid last read its game. */
export interface FarmSituation {
  inputs: PlanInputs;
  /** The village the plan starts from: more villages are for phase 5. */
  own: OwnVillage;
  /** Its troop movements. */
  commands: Command[];
  /** Units at home in it, before the limits. */
  home: UnitCounts;
  limits: UnitLimits;
  /** Units still out on attacks Druid sent, which count against the limits. */
  farmingOut: UnitCounts;
  /** Villages left out for now, after the game refused an attack on them. */
  refused: number[];
  whitelist: number[];
  /** How many reports the estimates rest on. */
  reports: number;
}

/** What the account's plan starts from; null until its game has been read. */
export function farmSituation({
  store,
  map,
  username,
  settings,
  now,
}: {
  store: GameStore;
  map: MapStore;
  username: string;
  settings: FarmingSettings;
  now: Date;
}): FarmSituation | null {
  const config = store.worldConfig();
  const read = store.lastRead(username);
  if (!config || !read) return null;
  const villages = store.villagesOf(read.playerId);
  const own = villages[0];
  if (!own) return null;
  const allCommands = store.commandsOf(villages.map((village) => village.village.id));
  const commands = allCommands.filter((command) => command.villageId === own.village.id);
  const away: UnitCounts = {};
  for (const command of commands) {
    for (const [unit, count] of Object.entries(command.units)) {
      away[unit] = (away[unit] ?? 0) + count;
    }
  }
  const limits = store.unitLimits(own.village.id);
  const farmingOut = store.farmingOut(own.village.id, now);
  const units = farmingUnits(own.home, away, limits, farmingOut);
  const refused = store.refusedTargets(username, new Date(now.getTime() - REFUSED_FOR_MS));
  const whitelist = store.whitelist();
  const reports = store.allReports();
  const points = new Map(
    map.players([read.playerId, ...whitelist]).map((player) => [player.id, player.points]),
  );
  const ownPoints = points.get(read.playerId);
  const rule = config.attackRatio;
  const barred: OutOfRange[] = [];
  const morale = new Map<number, number>();
  const shown = store.moraleShown(username, new Date(now.getTime() - MORALE_KEPT_MS));
  for (const playerId of whitelist) {
    const theirs = points.get(playerId);
    if (rule && ownPoints !== undefined && theirs !== undefined) {
      if (outOfRange(rule, ownPoints, theirs, now)) {
        barred.push({ playerId, points: theirs, ratio: rule.ratio, until: rule.until });
      }
    }
    const estimate =
      ownPoints !== undefined && theirs !== undefined ? estimatedMorale(ownPoints, theirs) : 1;
    morale.set(playerId, shown.get(playerId) ?? estimate);
  }
  const out = new Set(barred.map((player) => player.playerId));
  const model = buildFarmModel({ config, reports, commands: allCommands });
  // Each village's points on the map when a scout last saw its buildings.
  const seenPoints = new Map<number, number>();
  for (const [villageId, history] of model.histories) {
    if (history.buildingsAt === undefined) continue;
    const seen = map.pointsAt(villageId, history.buildingsAt);
    if (seen !== undefined) seenPoints.set(villageId, seen);
  }
  return {
    inputs: {
      now,
      config,
      settings,
      model,
      seenPoints,
      playerId: read.playerId,
      village: own.village,
      home: units.home,
      away: units.away,
      // Without churches everyone fights at full strength; with them, unknown faith is
      // taken as half strength, the safe side.
      faith: config.church ? (own.faith ?? false) : true,
      villages: map
        .farmableVillages(whitelist)
        .filter((village) => !refused.has(village.id) && !out.has(village.playerId)),
      morale,
      outOfRange: barred,
      playerAttack: smallestPlayerAttack(config.fakeLimit, own.points),
      ...regularRaids(store.attemptsSince(username, now.getTime() - REGULAR_WINDOW_MS), now),
      returning: returningUnits(commands),
      relics:
        settings.relicHunting && config.relics && own.population !== null
          ? relicHunt({
              found: store.relicsFound(username, polishDay(now.getTime())) ?? 0,
              population: own.population,
              commands,
              config,
              now,
              tries: relicTriesToday(store, username, now),
            })
          : null,
    },
    own,
    commands,
    home: own.home,
    limits,
    farmingOut,
    refused: [...refused],
    whitelist,
    reports: reports.length,
  };
}

/**
 * The units the plan may use: at home, within each unit's limit less what is out farming
 * already; and, for ranking villages while units are out, those of the rest that may farm.
 */
export function farmingUnits(
  home: UnitCounts,
  away: UnitCounts,
  limits: UnitLimits,
  out: UnitCounts,
): { home: UnitCounts; away: UnitCounts } {
  const pool: UnitCounts = {};
  const elsewhere: UnitCounts = {};
  for (const unit of new Set([...Object.keys(home), ...Object.keys(away)])) {
    const atHome = home[unit] ?? 0;
    const outside = away[unit] ?? 0;
    // A percent is of all the village has: at home and out, farming or not.
    const limit =
      limits[unit] === undefined ? undefined : limitCount(limits[unit], atHome + outside);
    const usable =
      limit === undefined ? atHome : Math.min(atHome, Math.max(0, limit - (out[unit] ?? 0)));
    const others =
      limit === undefined ? outside : Math.max(0, Math.min(atHome + outside, limit) - usable);
    if (usable > 0) pool[unit] = usable;
    if (others > 0) elsewhere[unit] = others;
  }
  return { home: pool, away: elsewhere };
}

/** The village's units on their way home: attacks coming back, and returns. */
export function returningUnits(commands: readonly Command[]): Returning[] {
  return commands.flatMap((command) => {
    if (command.type === 'return')
      return [{ at: Date.parse(command.arrivesAt), units: command.units }];
    if (command.type === 'attack' && command.returnsAt !== null) {
      return [{ at: Date.parse(command.returnsAt), units: command.units }];
    }
    return [];
  });
}

/** Where the account's units would go now; null until its game has been read. */
export function accountPlan(options: Parameters<typeof farmSituation>[0]): FarmPlan | null {
  const situation = farmSituation(options);
  return situation && farmPlan(situation.inputs);
}

/** What the village holds and what each report was predicted to find, for its panel. */
export function villageForecast({
  store,
  map,
  villageId,
  now,
}: {
  store: GameStore;
  map: MapStore;
  villageId: number;
  now: Date;
}): { predictions: Record<string, number>; estimate: VillageEstimate | null } {
  const model = worldModel(store);
  if (!model) return { predictions: {}, estimate: null };
  const owner = map.village(villageId)?.village.playerId;
  const farmable = owner === 0 || (owner !== undefined && store.whitelist().includes(owner));
  return {
    predictions: predictionsFor(model, villageId),
    estimate: farmable ? villageEstimate(model, villageId, now) : null,
  };
}

/** The whitelisted players, named as the map names them, with their points. */
export function whitelistOf(store: GameStore, map: MapStore): WhitelistedPlayer[] {
  const ids = store.whitelist();
  const players = new Map(map.players(ids).map((player) => [player.id, player]));
  return ids.map((id) => ({
    id,
    name: players.get(id)?.name ?? `#${id}`,
    points: players.get(id)?.points ?? null,
  }));
}
