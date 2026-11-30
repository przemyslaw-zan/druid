// How much a village has to take, as far as the account's reports tell. The numbers follow
// the game's own tables; the rest is measured from the reports (see the comparisons).
import { RESOURCES, type Report, type Resources } from '@druid/shared';
import { wallDefence } from './battle';

const HOUR = 3_600_000;
const NOTHING: Resources = { wood: 0, stone: 0, iron: 0 };

/** The buildings that decide how much a village has to take. */
export interface FarmBuildings {
  wood: number;
  stone: number;
  iron: number;
  storage: number;
  hide: number;
}

/** Assumed when no scout has seen any village's buildings yet. */
const FALLBACK_BUILDINGS: FarmBuildings = { wood: 1, stone: 1, iron: 1, storage: 1, hide: 1 };

/**
 * Resources an hour from a tartak, cegielnia or huta żelaza: 30 at level 1 and about 16%
 * more every level (the game's table), and 5 without the building, as the reports confirm.
 */
export function hourlyProduction(level: number, worldSpeed = 1): number {
  return (level <= 0 ? 5 : Math.round(30 * 1.163118 ** (level - 1))) * worldSpeed;
}

/** What a spichlerz holds of each resource. */
export function storageCapacity(level: number): number {
  return Math.round(1000 * 1.2294934 ** (Math.max(level, 1) - 1));
}

/** What a schowek keeps from attackers, of each resource. */
export function hiddenAmount(level: number): number {
  return level <= 0 ? 0 : Math.round(150 * 1.3335 ** (level - 1));
}

/** What the account's reports on one village tell, up to the newest of them. */
export interface VillageHistory {
  /** The newest report: when Druid last had news of the village. */
  latest: Report;
  /** What was left at a moment: what a scout saw, or nothing after a haul below capacity. */
  anchor: { at: number; resources: Resources } | undefined;
  /** What full hauls without a scout took after the anchor. */
  hauls: { at: number; resources: Resources }[];
  /** From the newest report a scout saw them in. */
  buildings: FarmBuildings | undefined;
  /** When that was; undefined while no scout has seen them. */
  buildingsAt: number | undefined;
  wall: number;
  /**
   * Whether the newest report shows a wall the attack can't have been sized for: its scouts
   * saw the village's wall for the first time, or higher than before, and no troops in it.
   * Losses that wall caused only call for attacks sized to it (the user's choice,
   * 2026-11-28).
   */
  newWall: boolean;
}

/** The history with one more report, which must not be older than the others. */
export function withReport(history: VillageHistory | undefined, report: Report): VillageHistory {
  const at = Date.parse(report.at);
  let anchor = history?.anchor;
  let hauls = history?.hauls ?? [];
  const seen = report.spy?.resources;
  if (seen) {
    anchor = { at, resources: seen };
    hauls = [];
  } else if (report.loot && report.loot.carried < report.loot.capacity) {
    // The army could have carried more, so it took everything there was to take.
    anchor = { at, resources: NOTHING };
    hauls = [];
  } else if (report.loot && anchor) {
    hauls = [...hauls, { at, resources: report.loot.resources }];
  }
  const levels = report.spy?.buildings;
  const wall = levels ? (levels.wall ?? 0) : (history?.wall ?? 0);
  const wallBefore = history?.buildings ? history.wall : undefined;
  // The defending units shown, and none of them: what the report can't show might be there.
  const empty =
    report.defender !== null && !Object.values(report.defender.units).some((count) => count > 0);
  return {
    latest: report,
    anchor,
    hauls,
    buildings: levels
      ? {
          wood: levels.wood ?? 0,
          stone: levels.stone ?? 0,
          iron: levels.iron ?? 0,
          storage: levels.storage ?? 1,
          hide: levels.hide ?? 0,
        }
      : history?.buildings,
    buildingsAt: levels ? at : history?.buildingsAt,
    wall,
    newWall:
      Boolean(levels) && empty && wall > 0 && (wallBefore === undefined || wall > wallBefore),
  };
}

/**
 * Why the village should be left alone, judging by its newest report: losses, troops in
 * it, or a wall higher than the walls whose defence Druid knows. Lower walls only call for
 * a stronger attack, and so do losses to a wall the report shows for the first time (see
 * {@link VillageHistory.newWall}): later attacks are sized to it. Other losses, which the
 * report can't explain, leave the village alone.
 */
export function exclusionOf(history: VillageHistory): 'losses' | 'defenders' | 'wall' | null {
  const lost = Object.values(history.latest.lost).some((count) => count > 0);
  if (lost && !history.newWall) return 'losses';
  if (Object.values(history.latest.defender?.units ?? {}).some((count) => count > 0)) {
    return 'defenders';
  }
  return wallDefence(history.wall) === undefined ? 'wall' : null;
}

export interface EstimateContext {
  worldSpeed: number;
  /** For villages whose buildings no scout has seen. */
  typicalBuildings: FarmBuildings;
}

/** An attack on its way to the village, which will take up to what it can carry. */
export interface Incoming {
  arrivesAt: number;
  capacity: number;
}

/** Production an hour of each resource, and the most of each there can be to take. */
export function economyOf(history: VillageHistory | undefined, context: EstimateContext) {
  const buildings = history?.buildings ?? context.typicalBuildings;
  return {
    perHour: {
      wood: hourlyProduction(buildings.wood, context.worldSpeed),
      stone: hourlyProduction(buildings.stone, context.worldSpeed),
      iron: hourlyProduction(buildings.iron, context.worldSpeed),
    } satisfies Resources,
    limit: Math.max(0, storageCapacity(buildings.storage) - hiddenAmount(buildings.hide)),
  };
}

/**
 * What the village is expected to hold at `at`, before any discount: the last known amount,
 * plus what it has produced since (up to what it can hold), minus what attacks took since.
 * Undefined while nothing is known.
 */
export function balanceAt(
  history: VillageHistory,
  context: EstimateContext,
  at: number,
): Resources | undefined {
  if (!history.anchor) return undefined;
  const { perHour, limit } = economyOf(history, context);
  let balance = { ...history.anchor.resources };
  let time = history.anchor.at;
  const grow = (until: number) => {
    const hours = Math.max(0, until - time) / HOUR;
    for (const resource of RESOURCES) {
      const grown = Math.min(limit, balance[resource] + perHour[resource] * hours);
      // A scout may have seen more than the assumed spichlerz holds; that stays.
      balance[resource] = Math.max(balance[resource], grown);
    }
    time = Math.max(time, until);
  };
  for (const haul of [...history.hauls].sort((a, b) => a.at - b.at)) {
    if (haul.at > at) break;
    grow(haul.at);
    balance = without(balance, haul.resources);
  }
  grow(at);
  return balance;
}

/** 1 for fresh news, halving for every `halfLifeHours` it has aged. */
export function confidenceAfter(ageHours: number, halfLifeHours: number): number {
  return 0.5 ** (Math.max(0, ageHours) / halfLifeHours);
}

/** What a village is expected to hold at a moment. */
export interface Expectation {
  /** Before the discount: what it holds if nobody else farms it in the meantime. */
  balance: Resources;
  /** How far the news is trusted for its age, from 1 (fresh) down. */
  confidence: number;
  /**
   * What an attack getting there then is expected to find: the balance as far as the news
   * is trusted, and for the rest what a village without news typically holds.
   */
  expected: number;
  /**
   * Of that, what the attacks on their way that get there later would leave. They would
   * carry the rest anyway, so this is all one more attack getting there first adds to the
   * account's loot: all of `expected` where none comes later, nothing where the next one
   * can carry everything.
   */
  spare: number;
}

/**
 * What the village is expected to hold at `at`. Fresh news is taken as it is; as it ages,
 * the expectation moves from it towards `typical`, what an attack on a village Druid has
 * no news of typically finds (the first-visit haul), rather than towards nothing. So a
 * village not heard of for a day is worth as much as one never visited, not less.
 *
 * An attack on its way counts as news once it gets there: it takes what the village is
 * expected to hold then, up to what it carries, and the village starts again from what is
 * left, its news as old as that moment. So one more attack is worth sending only where the
 * first can't carry all that is expected, or once enough has grown back. An attack getting
 * there before one on its way is worth only what that one would leave (see
 * {@link Expectation.spare}): before this, the cavalry overtook the infantry on 59 of 436
 * raids, and the overtaken raids brought back 1 231 of the 6 077 expected. Undefined while
 * nothing is known.
 */
export function expectationAt(
  history: VillageHistory,
  context: EstimateContext,
  at: number,
  incoming: readonly Incoming[],
  halfLifeHours: number,
  typical: number,
): Expectation | undefined {
  /** The village once an attack has taken its share, its news as old as that moment. */
  const after = (state: VillageHistory, newsAt: number, attack: Incoming) => {
    const there = balanceAt(state, context, attack.arrivesAt);
    if (!there) return undefined;
    const confidence = confidenceAfter((attack.arrivesAt - newsAt) / HOUR, halfLifeHours);
    const left = takeUpTo(believed(there, confidence, typical), attack.capacity);
    return { ...state, anchor: { at: attack.arrivesAt, resources: left }, hauls: [] };
  };
  const onTheWay = incoming
    .filter((attack) => attack.arrivesAt > Date.parse(history.latest.at))
    .sort((a, b) => a.arrivesAt - b.arrivesAt);

  let current = history;
  let newsAt = Date.parse(history.latest.at);
  for (const attack of onTheWay.filter((attack) => attack.arrivesAt <= at)) {
    const next = after(current, newsAt, attack);
    if (!next) return undefined;
    current = next;
    newsAt = attack.arrivesAt;
  }
  const balance = balanceAt(current, context, at);
  if (!balance) return undefined;
  const confidence = confidenceAfter((at - newsAt) / HOUR, halfLifeHours);
  const expected = total(believed(balance, confidence, typical));

  // The attacks getting there later take their share as if nothing came first.
  let left = expected;
  let later = current;
  let laterNewsAt = newsAt;
  for (const attack of onTheWay.filter((attack) => attack.arrivesAt > at)) {
    const next = after(later, laterNewsAt, attack);
    if (!next) break;
    later = next;
    laterNewsAt = attack.arrivesAt;
    left = total(next.anchor.resources);
  }
  return { balance, confidence, expected, spare: Math.min(expected, left) };
}

/**
 * What the village is believed to hold: the balance as far as the news is trusted, and the
 * typical haul for the rest, shared evenly among the three resources.
 */
function believed(balance: Resources, confidence: number, typical: number): Resources {
  const rest = (typical / 3) * (1 - confidence);
  return {
    wood: balance.wood * confidence + rest,
    stone: balance.stone * confidence + rest,
    iron: balance.iron * confidence + rest,
  };
}

export function total(resources: Resources): number {
  return resources.wood + resources.stone + resources.iron;
}

/** A report whose findings are exact, and what the earlier reports predicted it would find. */
export interface Comparison {
  reportId: number;
  villageId: number;
  /** Hours since the report before it: how old the news was. */
  ageHours: number;
  predicted: number;
  found: number;
}

/**
 * Builds each village's history from its reports, oldest first, and compares every report
 * that shows exactly what the village held (a scout saw what was left, or the army came back
 * below capacity) with what the reports before it predicted.
 */
export function readHistories(
  reports: readonly Report[],
  context: EstimateContext,
): { histories: Map<number, VillageHistory>; comparisons: Comparison[] } {
  const histories = new Map<number, VillageHistory>();
  const comparisons: Comparison[] = [];
  const ordered = [...reports].sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.id - b.id);
  for (const report of ordered) {
    const villageId = report.target.id;
    const before = histories.get(villageId);
    const found = foundBy(report);
    if (before && found !== undefined) {
      const at = Date.parse(report.at);
      const predicted = balanceAt(before, context, at);
      if (predicted) {
        comparisons.push({
          reportId: report.id,
          villageId,
          ageHours: (at - Date.parse(before.latest.at)) / HOUR,
          predicted: Math.round(total(predicted)),
          found,
        });
      }
    }
    histories.set(villageId, withReport(before, report));
  }
  return { histories, comparisons };
}

/** Everything the village held, when the report shows it exactly. */
function foundBy(report: Report): number | undefined {
  const carried = report.loot?.carried ?? 0;
  if (report.spy?.resources) return carried + total(report.spy.resources);
  if (report.loot && report.loot.carried < report.loot.capacity) return carried;
  return undefined;
}

export const DEFAULT_HALF_LIFE_HOURS = 6;
const MIN_COMPARISONS = 3;

/** A village that held less than this share of what was predicted had been raided by others. */
export const RAIDED_SHARE = 1 / 3;
const SHORTEST_HALF_LIFE = 0.5;
const LONGEST_HALF_LIFE = 48;

/**
 * After how many hours a village has been raided by someone else as often as not: the
 * chance it is still as the reports left it is 0.5^(age ÷ half-life), and the half-life is
 * the one that best explains which compared villages had been raided (held less than a
 * third of the prediction) at which age. Fitting the share of the prediction found instead
 * (until 2026-11-28) gave 4.4 hours on the user's data, where villages had been raided half
 * the time after two or three hours and four times in five after six: it is 1.6.
 */
export function measureHalfLife(comparisons: readonly Comparison[]): {
  hours: number;
  comparisons: number;
} {
  const usable = comparisons.filter((c) => c.predicted >= 20 && c.ageHours > 0);
  if (usable.length < MIN_COMPARISONS) {
    return { hours: DEFAULT_HALF_LIFE_HOURS, comparisons: 0 };
  }
  // The log-likelihood is concave in the rate, so a golden-section search finds its top.
  const likelihood = (rate: number) =>
    usable.reduce((sum, comparison) => {
      const untouched = Math.exp(-rate * comparison.ageHours);
      const raided = comparison.found < comparison.predicted * RAIDED_SHARE;
      return sum + Math.log(Math.max(1e-12, raided ? 1 - untouched : untouched));
    }, 0);
  let low = Math.LN2 / LONGEST_HALF_LIFE;
  let high = Math.LN2 / SHORTEST_HALF_LIFE;
  const golden = (Math.sqrt(5) - 1) / 2;
  let a = high - golden * (high - low);
  let b = low + golden * (high - low);
  let likelihoodA = likelihood(a);
  let likelihoodB = likelihood(b);
  for (let step = 0; step < 80; step++) {
    if (likelihoodA < likelihoodB) {
      low = a;
      a = b;
      likelihoodA = likelihoodB;
      b = low + golden * (high - low);
      likelihoodB = likelihood(b);
    } else {
      high = b;
      b = a;
      likelihoodB = likelihoodA;
      a = high - golden * (high - low);
      likelihoodA = likelihood(a);
    }
  }
  const hours = Math.LN2 / ((low + high) / 2);
  return {
    hours: Math.round(Math.min(LONGEST_HALF_LIFE, Math.max(SHORTEST_HALF_LIFE, hours)) * 100) / 100,
    comparisons: usable.length,
  };
}

/** What a first attack on a village typically brings back, from the account's reports. */
export function measureFirstVisits(
  reports: readonly Report[],
  fallback: number,
): { haul: number; visits: number } {
  const first = new Map<number, Report>();
  for (const report of reports) {
    if (!report.loot) continue;
    const seen = first.get(report.target.id);
    if (!seen || Date.parse(report.at) < Date.parse(seen.at)) first.set(report.target.id, report);
  }
  const hauls = [...first.values()].map((report) => report.loot?.carried ?? 0);
  if (hauls.length < MIN_COMPARISONS) return { haul: fallback, visits: 0 };
  return { haul: Math.round(median(hauls)), visits: hauls.length };
}

/** The usual level of each building among the villages a scout has seen. */
export function typicalBuildings(histories: Iterable<VillageHistory>): FarmBuildings {
  const seen = [...histories].flatMap((history) => (history.buildings ? [history.buildings] : []));
  if (seen.length === 0) return FALLBACK_BUILDINGS;
  const level = (building: keyof FarmBuildings) =>
    Math.floor(median(seen.map((buildings) => buildings[building])));
  return {
    wood: level('wood'),
    stone: level('stone'),
    iron: level('iron'),
    storage: Math.max(1, level('storage')),
    hide: level('hide'),
  };
}

function without(balance: Resources, taken: Resources): Resources {
  return {
    wood: Math.max(0, balance.wood - taken.wood),
    stone: Math.max(0, balance.stone - taken.stone),
    iron: Math.max(0, balance.iron - taken.iron),
  };
}

/** An attack takes up to what it can carry, from each resource in proportion. */
function takeUpTo(balance: Resources, capacity: number): Resources {
  const all = total(balance);
  if (all <= capacity) return { ...NOTHING };
  const left = (all - capacity) / all;
  return { wood: balance.wood * left, stone: balance.stone * left, iron: balance.iron * left };
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[middle] ?? 0)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}
