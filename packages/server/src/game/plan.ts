// Where the account's units would go now: every farmable village is ranked by what an attack
// is expected to bring back for the hours it is away, and attacks are made from the units at
// home, best first, each strong enough to win without losses. Nothing here sends anything.
import {
  carryCapacity,
  GROUPS,
  populationOf,
  SCOUT,
  UNIT_GROUPS,
  type Attempt,
  type Command,
  type ExcludedVillage,
  type Exclusion,
  type FarmingSettings,
  type FarmPlan,
  type GameVillage,
  type OutOfRange,
  type MapVillage,
  type PlannedAttack,
  type RankedVillage,
  type RelicHunt,
  type Report,
  type Resources,
  type UnitCounts,
  type UnitGroup,
  type VillageEstimate,
  type WorldConfig,
} from '@druid/shared';
import { fightingShare, makeSafe, wallDefence, winsWithoutLosses } from './battle';
import {
  economyOf,
  exclusionOf,
  expectationAt,
  measureFirstVisits,
  measureHalfLife,
  readHistories,
  total,
  typicalBuildings,
  type Comparison,
  type EstimateContext,
  type FarmBuildings,
  type Incoming,
  type VillageHistory,
} from './estimate';

const HOUR = 3_600_000;
const MINUTE = 60_000;
const RANKING_SIZE = 20;
/** How many of a group's best villages each planned attack is chosen among. */
const SHORTLIST = 40;
/**
 * Where stale news tends to until three first raids have been measured: what the standard
 * raiding parties carried, before frontier scouting replaced them.
 */
const NO_FIRST_VISITS_HAUL = 325;
/** Raided at least this often in a day, a village is farmed regularly. */
const REGULAR_RAIDS = 2;

/** What the estimates rest on: every village's history, and what the reports measured. */
export interface FarmModel {
  context: EstimateContext;
  histories: Map<number, VillageHistory>;
  comparisons: Comparison[];
  halfLife: { hours: number; comparisons: number };
  /** What a first attack typically brings (the usual amount): where stale news tends to. */
  firstVisits: { haul: number; visits: number };
  /**
   * The highest wall a scout has seen in a barbarian village (0 before any is seen).
   * Barbarian villages grow alike, so one that has built a wall means any of them may
   * have. It is assumed in every barbarian village no scout has seen, whatever its size;
   * in a player's village, at least wall 1 (see assumedWall).
   */
  barbarianWall: number;
  /** The account's attacks on their way, by village, with what they can carry. */
  incoming: Map<number, Incoming[]>;
}

/**
 * The wall of a village no scout has seen: in a barbarian village, the highest seen in one
 * (the user's choice, 2026-11-28: a village's points say nothing about its wall); in a
 * player's village, at least 1 (the user's choice, 2026-11-27), since players build.
 */
export function assumedWall(model: FarmModel, village: MapVillage | undefined): number {
  return village?.playerId === 0 ? model.barbarianWall : Math.max(1, model.barbarianWall);
}

export function buildFarmModel({
  config,
  reports,
  commands,
}: {
  config: WorldConfig;
  reports: readonly Report[];
  commands: readonly Command[];
}): FarmModel {
  // Villages no scout has seen are assumed to have the usual buildings, which the first
  // reading of the histories finds; the second measures the estimates with them.
  const first = readHistories(reports, {
    worldSpeed: config.speed,
    typicalBuildings: typicalBuildings([]),
  });
  const context = {
    worldSpeed: config.speed,
    typicalBuildings: typicalBuildings(first.histories.values()),
  };
  const { histories, comparisons } = readHistories(reports, context);
  // Walls scouts have seen in villages that were barbarian then; players build their own.
  const barbarianWalls = [...histories.values()]
    .filter((history) => history.buildings && history.latest.targetPlayerId === 0)
    .map((history) => history.wall);

  const incoming = new Map<number, Incoming[]>();
  for (const command of commands) {
    if (command.type !== 'attack') continue;
    const arrivesAt = Date.parse(command.arrivesAt);
    // An attack whose report has been read is already in the village's history.
    const latest = histories.get(command.target.id)?.latest;
    if (latest && Date.parse(latest.at) >= arrivesAt) continue;
    const list = incoming.get(command.target.id) ?? [];
    list.push({ arrivesAt, capacity: carryCapacity(command.units, config) });
    incoming.set(command.target.id, list);
  }

  return {
    context,
    histories,
    comparisons,
    halfLife: measureHalfLife(comparisons),
    firstVisits: measureFirstVisits(reports, NO_FIRST_VISITS_HAUL),
    barbarianWall: Math.max(0, ...barbarianWalls),
    incoming,
  };
}

/** What the village is expected to hold when an attack gets there (see expectationAt). */
function expectationOf(model: FarmModel, history: VillageHistory, villageId: number, at: number) {
  return expectationAt(
    history,
    model.context,
    at,
    model.incoming.get(villageId) ?? [],
    model.halfLife.hours,
    model.firstVisits.haul,
  );
}

export interface PlanInputs {
  now: Date;
  config: WorldConfig;
  settings: FarmingSettings;
  model: FarmModel;
  /** The account's player, whose own villages are never targets. */
  playerId: number;
  /** The village the plan starts from, and the units at home in it. */
  village: GameVillage;
  home: UnitCounts;
  /** Units of the village away on troop movements, for ranking while they are out. */
  away: UnitCounts;
  /** Whether the village's troops fight with faith (full strength) or at half strength. */
  faith: boolean;
  /** Every village that may be farmed: barbarian ones and those of whitelisted players. */
  villages: readonly MapVillage[];
  /** The villages farmed regularly: raided at least twice in the last day (see regularRaids). */
  regular: ReadonlySet<number>;
  /** How far, in squares, the farthest of them is: where the frontier starts. */
  farmedReach: number;
  /** Scouts out on frontier duty now. */
  scoutsOut: number;
  /** Relic hunting, while it is on and the world has relics; null otherwise. */
  relics: RelicHunt | null;
  /** The village's units on their way home, and when each lot gets there. */
  returning: readonly Returning[];
  /**
   * Morale against each whitelisted player (0–1): as the game last showed it, or estimated
   * from the points (see estimatedMorale). Barbarian villages are always 100%.
   */
  morale: ReadonlyMap<number, number>;
  /** Whitelisted players the points rule keeps from attack: their villages aren't here. */
  outOfRange: readonly OutOfRange[];
  /**
   * The population an attack on a player's village must have at least: a share of the
   * attacking village's points (see WorldConfig.fakeLimit). Barbarian villages need none.
   */
  playerAttack: number;
}

/** Units on their way home to the village, and when they get there (Unix milliseconds). */
export interface Returning {
  at: number;
  units: UnitCounts;
}

/**
 * From the account's attempts of the last day: the villages raided at least twice, how far
 * the farthest of them is, and the scouts still out on frontier duty.
 */
export function regularRaids(
  attempts: readonly Attempt[],
  now: Date,
): Pick<PlanInputs, 'regular' | 'farmedReach' | 'scoutsOut'> {
  const raids = new Map<number, { count: number; distance: number }>();
  let scoutsOut = 0;
  for (const attempt of attempts) {
    if (attempt.outcome !== 'sent') continue;
    if (attempt.attack.kind === 'scout') {
      if (attempt.returnsAt && Date.parse(attempt.returnsAt) > now.getTime()) {
        scoutsOut += attempt.attack.units[SCOUT] ?? 1;
      }
      continue;
    }
    const seen = raids.get(attempt.attack.village.id);
    raids.set(attempt.attack.village.id, {
      count: (seen?.count ?? 0) + 1,
      distance: attempt.attack.distance,
    });
  }
  const regular = [...raids].filter(([, raid]) => raid.count >= REGULAR_RAIDS);
  return {
    regular: new Set(regular.map(([id]) => id)),
    farmedReach: Math.max(0, ...regular.map(([, raid]) => raid.distance)),
    scoutsOut,
  };
}

/** The share of its strength an attack keeps against a village's owner: all of it on barbarians. */
export function moraleAgainst(inputs: Pick<PlanInputs, 'morale'>, playerId: number): number {
  return playerId === 0 ? 1 : (inputs.morale.get(playerId) ?? 1);
}

/** What one group's attack on a village would find, and how good a use of the units it is. */
interface Evaluation {
  village: MapVillage;
  distance: number;
  firstVisit: boolean;
  /** As a scout saw it, or assumed (see assumedWall); and the defence it gives. */
  wall: number;
  defence: number;
  /** The share of its strength an attack keeps there: the morale against its owner. */
  morale: number;
  /** What the attack adds to the account's loot (see Expectation.spare). */
  expected: number;
  /** What attacks on their way that get there later would carry of what it finds anyway. */
  claimed: number;
  estimate: number | null;
  confidence: number | null;
  lastReportAt: string | null;
  buildingsKnown: boolean;
  hoursAway: number;
  score: number;
}

export function farmPlan(inputs: PlanInputs): FarmPlan {
  const { model, settings } = inputs;
  const now = inputs.now.getTime();
  const owned = addUnits(inputs.home, inputs.away);
  const excluded: ExcludedVillage[] = [];
  const candidates: MapVillage[] = [];
  let dry = 0;

  for (const village of inputs.villages) {
    if (village.playerId === inputs.playerId) continue;
    const history = model.histories.get(village.id);
    const reason = history && exclusionOf(history);
    if (history && reason) {
      excluded.push({
        village: gameVillage(village),
        playerId: village.playerId,
        distance: distanceBetween(inputs.village, village),
        reason,
        reportId: history.latest.id,
        reportAt: history.latest.at,
      });
      continue;
    }
    // Where nothing is known of what it holds, the first attack or scout on its way waits
    // for its report before anything more goes.
    if (!history?.anchor && model.incoming.has(village.id)) continue;
    if (history?.anchor && expectedAt(model, history, village.id, now) < settings.minimumHaul) {
      dry++;
    }
    candidates.push(village);
  }

  const ranked = {} as Record<UnitGroup, Evaluation[]>;
  for (const group of GROUPS) {
    const pool = onlyGroup(owned, group);
    const speed = slowestOf(pool, inputs.config);
    ranked[group] =
      speed === undefined
        ? []
        : candidates
            .map((village) => evaluate(inputs, village, speed))
            .filter(
              (evaluation) =>
                evaluation.expected >= settings.minimumHaul &&
                // Only where the group's units, all of them home, could win without losses.
                safeUnits(inputs, evaluation, group, pool) !== undefined,
            )
            .sort((a, b) => b.score - a.score || a.distance - b.distance);
  }

  const hunt = inputs.relics;
  const wanted = hunt && hunt.found < hunt.limit && !hunt.onTheWay ? hunt.needed : 0;
  const relicRaids = wanted > 0 ? withRelicAttack(inputs, ranked, wanted) : undefined;
  const gathering = wanted > 0 && !relicRaids ? gatheringFor(inputs, wanted) : undefined;
  const raids =
    relicRaids ??
    planAttacks(
      gathering ? { ...inputs, home: subtractUnits(inputs.home, gathering.kept) } : inputs,
      ranked,
    );
  const frontier = frontierOf(inputs, new Set(raids.map((raid) => raid.village.id)));
  // Frontier duty first, up to its share of the scouts; the rest go with raids.
  const spies = inputs.home[SCOUT] ?? 0;
  const runs = scoutingRuns(
    inputs,
    frontier.due,
    Math.min(spies, Math.max(0, settings.frontierScouts - inputs.scoutsOut)),
  );
  const onDuty = runs.reduce((total, run) => total + (run.units[SCOUT] ?? 0), 0);
  withScouts(inputs, raids, spies - onDuty);

  return {
    generatedAt: inputs.now.toISOString(),
    village: inputs.village,
    home: inputs.home,
    faith: inputs.faith,
    attacks: [...raids, ...runs],
    ranking: {
      slow: ranked.slow.slice(0, RANKING_SIZE).map(toRanked),
      fast: ranked.fast.slice(0, RANKING_SIZE).map(toRanked),
    },
    dry,
    excluded: excluded.sort((a, b) => a.distance - b.distance),
    model: {
      halfLifeHours: round(model.halfLife.hours, 1),
      comparisons: model.halfLife.comparisons,
      firstVisitHaul: model.firstVisits.haul,
      firstVisits: model.firstVisits.visits,
      extraHours: settings.extraHours,
      unscoutedWall: { barbarian: model.barbarianWall, players: Math.max(1, model.barbarianWall) },
    },
    frontier: {
      farmed: round(inputs.farmedReach, 1),
      reach: round(frontier.reach, 1),
      villages: frontier.villages,
      due: frontier.due.length,
      scoutsOut: inputs.scoutsOut,
    },
    outOfRange: [...inputs.outOfRange],
    relics: hunt && {
      ...hunt,
      gathering: gathering
        ? {
            group: gathering.group,
            units: gathering.units,
            at: new Date(gathering.at).toISOString(),
          }
        : null,
    },
  };
}

/** How many of a group's best villages, and of its richest, a relic's attack is tried on. */
const RELIC_CANDIDATES = 5;

/**
 * Relic hunting: the raids with one attack big enough for a relic, planned first, and the
 * rest with the units it leaves. It is tried on each group's best and richest villages, and
 * the raids that bring the most for the time they are away win (the sum of their scores):
 * a big attack's load is used best where there is much to carry, close by. Undefined when
 * no group can make one with the units at home.
 */
function withRelicAttack(
  inputs: PlanInputs,
  ranked: Record<UnitGroup, Evaluation[]>,
  needed: number,
): PlannedAttack[] | undefined {
  const rate = (raids: readonly PlannedAttack[]) =>
    raids.reduce((total, raid) => total + raid.score, 0);
  let best: PlannedAttack[] | undefined;
  for (const group of GROUPS) {
    for (const candidate of relicCandidates(ranked[group])) {
      const attack = attackOn(inputs, candidate, group, inputs.home, needed);
      if (!attack) continue;
      attack.relic = true;
      const raids = planAttacks(inputs, ranked, { attack, candidate });
      if (!best || rate(raids) > rate(best)) best = raids;
    }
  }
  return best;
}

/** The group's best villages by score, and its richest. */
function relicCandidates(evaluations: readonly Evaluation[]): Evaluation[] {
  const richest = [...evaluations].sort((a, b) => b.expected - a.expected);
  const picked = new Map<number, Evaluation>();
  for (const evaluation of [
    ...evaluations.slice(0, RELIC_CANDIDATES),
    ...richest.slice(0, RELIC_CANDIDATES),
  ]) {
    picked.set(evaluation.village.id, evaluation);
  }
  return [...picked.values()];
}

/** The units kept home to gather a relic's attack, and when they will all be there. */
interface Gathering {
  group: UnitGroup;
  /** The attack's units, and those of them home now. */
  units: UnitCounts;
  kept: UnitCounts;
  at: number;
}

/**
 * Relic hunting, while no group can make the attack with the units at home: the group whose
 * attack would be home soonest if the units coming back were kept for it. Only units the
 * plan may use count, home or out, so a group the user lets farm with none (or too few)
 * never gathers. Undefined when no group can make one.
 */
function gatheringFor(inputs: PlanInputs, needed: number): Gathering | undefined {
  const { config } = inputs;
  const share = fightingShare(inputs.faith);
  const emptyVillage = wallDefence(0) ?? 0;
  let best: Gathering | undefined;
  for (const group of GROUPS) {
    const allowed = onlyGroup(addUnits(inputs.home, inputs.away), group);
    // Without the group's first unit too: the rycerz may be away for hours while enough
    // lekkich are back much sooner.
    for (const order of [PADDING[group], PADDING[group].slice(1)]) {
      const start = padded({}, allowed, group, needed, config, order);
      const units =
        start && makeSafe(start, allowed, group, 0, emptyVillage, config, share, needed);
      const at = units && gatheredAt(units, allowed, inputs);
      if (!units || at === undefined || (best && best.at <= at)) continue;
      best = { group, units, kept: within(inputs.home, units), at };
    }
  }
  return best;
}

/** When all of `units` would be home, keeping those that come back; undefined if never. */
function gatheredAt(
  units: UnitCounts,
  allowed: UnitCounts,
  inputs: PlanInputs,
): number | undefined {
  const home = within(inputs.home, units);
  const enough = () => Object.entries(units).every(([unit, count]) => (home[unit] ?? 0) >= count);
  if (enough()) return inputs.now.getTime();
  for (const lot of [...inputs.returning].sort((a, b) => a.at - b.at)) {
    for (const [unit, count] of Object.entries(lot.units)) {
      if (unit in units) home[unit] = Math.min((home[unit] ?? 0) + count, allowed[unit] ?? 0);
    }
    if (enough()) return lot.at;
  }
  return undefined;
}

/** Of `units`, those the pool has. */
function within(pool: UnitCounts, units: UnitCounts): UnitCounts {
  return Object.fromEntries(
    Object.entries(units)
      .map(([unit, count]) => [unit, Math.min(count, pool[unit] ?? 0)] as const)
      .filter(([, count]) => count > 0),
  );
}

function subtractUnits(from: UnitCounts, units: UnitCounts): UnitCounts {
  const left = { ...from };
  for (const [unit, count] of Object.entries(units)) {
    left[unit] = (left[unit] ?? 0) - count;
    if ((left[unit] ?? 0) <= 0) delete left[unit];
  }
  return left;
}

/** A village due a look on frontier duty, and what is known of it. */
interface Due {
  village: MapVillage;
  distance: number;
  history: VillageHistory | undefined;
}

/**
 * Frontier duty's villages: the farmable ones within reach (the villages farmed regularly,
 * and the frontier's width beyond) that aren't farmed regularly, and of those the ones due
 * a look. A village is due without news for the set hours, or ever, and with nothing of
 * the account's on its way: never-seen ones first, then those heard of longest ago, nearer
 * ones before farther. One left out after its last report (defenders, losses) is looked at
 * again too, which shows whether that still holds. One being `raided` now isn't: the raid
 * brings the news.
 */
function frontierOf(
  inputs: PlanInputs,
  raided: ReadonlySet<number>,
): { reach: number; villages: number; due: Due[] } {
  const { model, settings } = inputs;
  const now = inputs.now.getTime();
  const reach = inputs.farmedReach + settings.frontierWidth;
  const within = inputs.villages
    .filter((village) => village.playerId !== inputs.playerId && !inputs.regular.has(village.id))
    .map((village) => ({
      village,
      distance: distanceBetween(inputs.village, village),
      history: model.histories.get(village.id),
    }))
    .filter(({ distance }) => distance <= reach);
  // Reports that say nothing of what it holds (full hauls without a scout) leave a village
  // as good as never seen: no raid goes there until a scout has looked.
  const newsAt = (history: VillageHistory | undefined) =>
    history?.anchor ? Date.parse(history.latest.at) : Number.NEGATIVE_INFINITY;
  const due = within
    .filter(
      ({ village, history }) =>
        !model.incoming.has(village.id) &&
        !raided.has(village.id) &&
        now - newsAt(history) >= settings.rescoutHours * HOUR,
    )
    .sort((a, b) => newsAt(a.history) - newsAt(b.history) || a.distance - b.distance);
  return { reach, villages: within.length, due };
}

/**
 * Lone scouts to the villages due a look, in order, while the `scouts` given last: one to
 * a barbarian village, and to a player's as many as the smallest attack on a player needs.
 */
function scoutingRuns(inputs: PlanInputs, due: readonly Due[], scouts: number): PlannedAttack[] {
  const scout = inputs.config.units.find((unit) => unit.id === SCOUT);
  if (!scout) return [];
  const now = inputs.now.getTime();
  let left = scouts;
  const runs: PlannedAttack[] = [];
  for (const { village, distance, history } of due) {
    if (left <= 0) break;
    const sent =
      village.playerId === 0 || scout.pop === 0
        ? 1
        : Math.max(1, Math.ceil(inputs.playerAttack / scout.pop));
    if (sent > left) continue;
    left -= sent;
    const oneWay = distance * scout.speed * MINUTE;
    runs.push({
      group: 'fast',
      village: gameVillage(village),
      playerId: village.playerId,
      distance: round(distance, 1),
      firstVisit: history === undefined,
      wall: history?.buildings ? history.wall : assumedWall(inputs.model, village),
      buildingsKnown: history?.buildings !== undefined,
      expected: 0,
      units: { [SCOUT]: sent },
      capacity: 0,
      arrivesAt: new Date(now + oneWay).toISOString(),
      returnsAt: new Date(now + 2 * oneWay).toISOString(),
      score: 0,
      kind: 'scout',
    });
  }
  return runs;
}

/**
 * The scouts left after frontier duty go with raids, one each, to the villages whose
 * buildings a scout saw longest ago, never-seen ones first (the user's choice,
 * 2026-11-29). Taken in the order raids were planned, the busiest villages had a scout on
 * every other raid while a quieter one went two days without. Of the villages whose
 * buildings no scout has seen, those Druid has never had news of go first: one raided
 * before without losses can't have much of a wall.
 */
function withScouts(inputs: PlanInputs, raids: PlannedAttack[], spies: number) {
  const history = (attack: PlannedAttack) => inputs.model.histories.get(attack.village.id);
  const seenAt = (attack: PlannedAttack) =>
    history(attack)?.buildingsAt ?? Number.NEGATIVE_INFINITY;
  const heardAt = (attack: PlannedAttack) => {
    const latest = history(attack)?.latest;
    return latest ? Date.parse(latest.at) : Number.NEGATIVE_INFINITY;
  };
  // Both never seen make NaN, which sorting takes as equal.
  const stalest = [...raids].sort((a, b) => seenAt(a) - seenAt(b) || heardAt(a) - heardAt(b));
  for (const attack of stalest.slice(0, Math.max(0, spies))) {
    attack.units = { ...attack.units, [SCOUT]: 1 };
  }
}

/** What a village of the map holds now, as far as the reports tell. */
export function villageEstimate(model: FarmModel, villageId: number, now: Date): VillageEstimate {
  const history = model.histories.get(villageId);
  const { perHour } = economyOf(history, model.context);
  const base = {
    perHour: Math.round(perHour.wood + perHour.stone + perHour.iron),
    buildingsKnown: history?.buildings !== undefined,
    lastReportAt: history?.latest.at ?? null,
    excluded: history ? exclusionOf(history) : null,
  };
  const expectation = history && expectationOf(model, history, villageId, now.getTime());
  if (!expectation) {
    return {
      ...base,
      firstVisit: history === undefined,
      // Nothing is known of what it holds: what a first attack typically brings.
      expected: model.firstVisits.haul,
      estimate: null,
      resources: null,
      confidence: null,
    };
  }
  const { balance, confidence, expected } = expectation;
  return {
    ...base,
    firstVisit: false,
    expected: Math.round(expected),
    estimate: Math.round(total(balance)),
    resources: {
      wood: Math.round(balance.wood),
      stone: Math.round(balance.stone),
      iron: Math.round(balance.iron),
    },
    confidence: round(confidence, 2),
  };
}

/** What the model believes about a village it has reports on, as a cycle's log keeps it. */
export interface KnownVillage {
  village: GameVillage;
  distance: number;
  latestReport: {
    id: number;
    at: string;
    carried: number | null;
    capacity: number | null;
    scouted: boolean;
  };
  /** The last known amount it rests on, and the full hauls since. */
  anchor: { at: string; resources: Resources } | null;
  haulsSinceAnchor: number;
  /** As a scout saw them; null when the usual levels are assumed. */
  buildings: FarmBuildings | null;
  wall: number;
  exclusion: Exclusion | null;
  perHour: number;
  /** The most there can be to take: the spichlerz less the schowek. */
  limit: number;
  incoming: { arrivesAt: string; capacity: number }[];
  /**
   * Before and after the age discount, at the plan's moment, and what of it the attacks on
   * their way would leave; null while nothing is known.
   */
  now: { estimate: number; confidence: number; expected: number; spare: number } | null;
}

/** Every village the reports tell about, nearest first. */
export function knownVillages(inputs: PlanInputs): KnownVillage[] {
  const { model } = inputs;
  const now = inputs.now.getTime();
  const onMap = new Map(inputs.villages.map((village) => [village.id, village]));
  const known: KnownVillage[] = [];
  for (const [villageId, history] of model.histories) {
    const { perHour, limit } = economyOf(history, model.context);
    const incoming = model.incoming.get(villageId) ?? [];
    const expectation = expectationOf(model, history, villageId, now);
    const { latest } = history;
    known.push({
      village: latest.target,
      distance: round(distanceBetween(inputs.village, latest.target), 1),
      latestReport: {
        id: latest.id,
        at: latest.at,
        carried: latest.loot?.carried ?? null,
        capacity: latest.loot?.capacity ?? null,
        scouted: latest.spy !== null,
      },
      anchor: history.anchor
        ? { at: new Date(history.anchor.at).toISOString(), resources: history.anchor.resources }
        : null,
      haulsSinceAnchor: history.hauls.length,
      buildings: history.buildings ?? null,
      wall: history.buildings ? history.wall : assumedWall(model, onMap.get(villageId)),
      exclusion: exclusionOf(history),
      perHour: Math.round(total(perHour)),
      limit,
      incoming: incoming.map((attack) => ({
        arrivesAt: new Date(attack.arrivesAt).toISOString(),
        capacity: attack.capacity,
      })),
      now: expectation
        ? {
            estimate: Math.round(total(expectation.balance)),
            confidence: round(expectation.confidence, 3),
            expected: Math.round(expectation.expected),
            spare: Math.round(expectation.spare),
          }
        : null,
    });
  }
  return known.sort((a, b) => a.distance - b.distance);
}

/** What the estimate predicted each report on the village would find, by report id. */
export function predictionsFor(model: FarmModel, villageId: number): Record<string, number> {
  return Object.fromEntries(
    model.comparisons
      .filter((comparison) => comparison.villageId === villageId)
      .map((comparison) => [String(comparison.reportId), comparison.predicted]),
  );
}

/**
 * Which group picks its villages first. The fast group would win the close villages on
 * score alone, since the same trip takes it half the time, and leave the slow one the far
 * ones. Picking first, the slow group takes the close ones and the fast one goes farther,
 * where distance costs it least. Both groups get used up either way, so about the same
 * villages are farmed (on the user's real data, 2 687 expected instead of 2 683), but the
 * infantry, the village's defence, is back sooner: its longest trip went from 4 h 24 min to
 * 3 h 17 min, and the cavalry's from 1 h 53 min to 2 h.
 */
const PICKING_ORDER: readonly UnitGroup[] = ['slow', 'fast'];

/**
 * Raids from the units at home: each group in turn (see {@link PICKING_ORDER}) takes, one
 * after another, the best-scoring attack it can still make on a village not yet taken,
 * sized to what the village is expected to hold and strong enough to win without losses.
 * Scouts are added afterwards (see withScouts). An attack planned `first` (a relic's) keeps
 * its village and units from the rest.
 */
function planAttacks(
  inputs: PlanInputs,
  ranked: Record<UnitGroup, Evaluation[]>,
  first?: Planned,
): PlannedAttack[] {
  const pool = { ...inputs.home };
  const taken = new Set<number>();
  const attacks: PlannedAttack[] = [];
  // An attack planned before the rest (a relic's): they go with the units it leaves.
  const byGroup: Record<UnitGroup, Planned[]> = { slow: [], fast: [] };
  if (first) {
    byGroup[first.attack.group].push(first);
    taken.add(first.attack.village.id);
    for (const [unit, count] of Object.entries(first.attack.units)) {
      pool[unit] = (pool[unit] ?? 0) - count;
    }
  }
  for (const group of PICKING_ORDER) {
    const planned = byGroup[group];
    for (;;) {
      let best: Planned | undefined;
      const shortlist = ranked[group].filter((e) => !taken.has(e.village.id)).slice(0, SHORTLIST);
      for (const candidate of shortlist) {
        const attack = attackOn(inputs, candidate, group, pool);
        if (attack && (!best || attack.score > best.attack.score)) best = { attack, candidate };
      }
      if (!best) break;
      planned.push(best);
      taken.add(best.attack.village.id);
      for (const [unit, count] of Object.entries(best.attack.units)) {
        pool[unit] = (pool[unit] ?? 0) - count;
      }
    }
    sendAlong(inputs, planned, group, pool);
    attacks.push(...planned.map(({ attack }) => attack));
  }
  return attacks;
}

/** An attack, with the ranking's evaluation of its village. */
interface Planned {
  attack: PlannedAttack;
  candidate: Evaluation;
}

/**
 * The group's units left at home that could never attack by themselves, as pikinierzy
 * can't without miecznicy to make even an attack on an empty village lossless, go along
 * with the group's attacks wherever those still win without losses. So the mix of units
 * is decided by what is home: idle units are worse than imperfectly used ones (the user's
 * principle), and back home together with the miecznicy, they can go out again. Each unit
 * joins the attacks it doesn't slow down, those on the villages expected to hold the most
 * first, and their extra carry counts in what those attacks are expected to bring back.
 *
 * More units are not always safer: each kind loses its share of the losses, so many
 * pikinierzy can make an attack lose one where fewer would not. Miecznicy joining later can
 * make room for them, so it goes round until no more units can join.
 */
function sendAlong(inputs: PlanInputs, planned: Planned[], group: UnitGroup, pool: UnitCounts) {
  const { config, settings } = inputs;
  const share = fightingShare(inputs.faith);
  const left = onlyGroup(pool, group);
  const emptyVillage = wallDefence(0) ?? 0;
  if (planned.length === 0 || Object.keys(left).length === 0) return;
  if (winsWithoutLosses(left, emptyVillage, config, share)) return;
  const richestFirst = [...planned].sort((a, b) => b.candidate.expected - a.candidate.expected);
  // Every round that adds units takes them from the pool, so the rounds come to an end.
  for (let joined = true; joined;) {
    joined = false;
    for (const unit of Object.keys(left)) {
      const pace = config.units.find((info) => info.id === unit)?.speed ?? Number.POSITIVE_INFINITY;
      for (const { attack, candidate } of richestFirst) {
        const speed = slowestOf(attack.units, config);
        if ((pool[unit] ?? 0) <= 0) break;
        if (speed === undefined || pace > speed) continue;
        for (let count = pool[unit] ?? 0; count > 0; count--) {
          const units = { ...attack.units, [unit]: (attack.units[unit] ?? 0) + count };
          if (!winsWithoutLosses(units, candidate.defence, config, share * candidate.morale)) {
            continue;
          }
          attack.units = units;
          attack.capacity = carryCapacity(units, config);
          const arriving = evaluate(inputs, candidate.village, speed);
          attack.expected = Math.round(Math.min(attack.capacity, arriving.expected));
          attack.score = round(attack.expected / (arriving.hoursAway + settings.extraHours), 2);
          pool[unit] = (pool[unit] ?? 0) - count;
          joined = true;
          break;
        }
      }
    }
  }
}

function attackOn(
  inputs: PlanInputs,
  candidate: Evaluation,
  group: UnitGroup,
  pool: UnitCounts,
  population = 0,
): PlannedAttack | undefined {
  const { config, settings } = inputs;
  const units = safeUnits(inputs, candidate, group, pool, population);
  const speed = units && slowestOf(units, config);
  if (!units || speed === undefined) return undefined;
  const capacity = carryCapacity(units, config);
  // The units decide how fast the attack is, and so what it finds when it gets there.
  const arriving = evaluate(inputs, candidate.village, speed);
  const expected = Math.min(capacity, arriving.expected);
  if (capacity < settings.minimumHaul || expected < settings.minimumHaul) return undefined;
  const oneWay = arriving.distance * speed * MINUTE;
  const now = inputs.now.getTime();
  return {
    group,
    village: gameVillage(candidate.village),
    playerId: candidate.village.playerId,
    distance: round(arriving.distance, 1),
    firstVisit: candidate.firstVisit,
    wall: candidate.wall,
    buildingsKnown: candidate.buildingsKnown,
    expected: Math.round(expected),
    units,
    capacity,
    arrivesAt: new Date(now + oneWay).toISOString(),
    returnsAt: new Date(now + 2 * oneWay).toISOString(),
    score: round(expected / ((2 * oneWay) / HOUR + settings.extraHours), 2),
  };
}

/**
 * The group's units for an attack on the village: enough to carry what it is expected to
 * hold, and enough to win without losses at the worst luck; for a relic, at least that
 * `population` too. Undefined when the pool can't make such an attack.
 */
function safeUnits(
  inputs: PlanInputs,
  candidate: Evaluation,
  group: UnitGroup,
  pool: UnitCounts,
  population = 0,
): UnitCounts | undefined {
  const { config } = inputs;
  const need = Math.ceil(candidate.expected);
  // An attack on a player takes at least the population the game asks of one.
  const least = Math.max(population, candidate.village.playerId === 0 ? 0 : inputs.playerAttack);
  const start = padded(fill(pool, group, need, config), pool, group, least, config);
  if (!start) return undefined;
  const share = fightingShare(inputs.faith) * candidate.morale;
  return makeSafe(start, pool, group, need, candidate.defence, config, share, least);
}

/**
 * The order units are added in to bring an attack up to a relic's population. Pikinierzy
 * are the ones usually left at home; the rycerz counts 10 at once; ciężka kawaleria comes
 * last, as it would slow the attack down.
 */
const PADDING: Record<UnitGroup, readonly string[]> = {
  slow: ['spear', 'axe', 'archer', 'sword'],
  fast: ['knight', 'light', 'marcher', 'heavy'],
};

/**
 * The attack with units added from the pool, in this order, until its population reaches
 * `population`.
 */
function padded(
  units: UnitCounts,
  pool: UnitCounts,
  group: UnitGroup,
  population: number,
  config: WorldConfig,
  order: readonly string[] = PADDING[group],
): UnitCounts | undefined {
  const attack = { ...units };
  for (const unit of order) {
    const each = config.units.find((info) => info.id === unit)?.pop ?? 0;
    const missing = population - populationOf(attack, config);
    if (missing <= 0) break;
    if (each === 0) continue;
    const added = Math.min((pool[unit] ?? 0) - (attack[unit] ?? 0), Math.ceil(missing / each));
    if (added > 0) attack[unit] = (attack[unit] ?? 0) + added;
  }
  return populationOf(attack, config) >= population ? attack : undefined;
}

function evaluate(inputs: PlanInputs, village: MapVillage, speedMinutes: number): Evaluation {
  const { model, settings } = inputs;
  const distance = distanceBetween(inputs.village, village);
  const oneWay = distance * speedMinutes * MINUTE;
  const hoursAway = (2 * oneWay) / HOUR;
  const history = model.histories.get(village.id);
  const arrivesAt = inputs.now.getTime() + oneWay;
  const expectation = history && expectationOf(model, history, village.id, arrivesAt);
  // Where nothing is known of what it holds, what a first attack typically brings, as for
  // news too old to trust. So the cavalry raids close villages it has never seen before far
  // ones with stale news (the user's choice, 2026-11-29: a lekki went 20 squares, to
  // 490|523, while 21 villages never seen lay within 10).
  let expected = model.firstVisits.haul;
  let claimed = 0;
  let estimate: number | null = null;
  let confidence: number | null = null;
  if (expectation) {
    estimate = total(expectation.balance);
    confidence = expectation.confidence;
    expected = expectation.spare;
    claimed = expectation.expected - expectation.spare;
  }
  const wall = history?.buildings ? history.wall : assumedWall(model, village);
  return {
    village,
    distance,
    firstVisit: history === undefined,
    wall,
    // Walls above the known ones are excluded before this, so there is always a defence.
    defence: wallDefence(wall) ?? Number.POSITIVE_INFINITY,
    morale: moraleAgainst(inputs, village.playerId),
    expected,
    claimed,
    estimate,
    confidence,
    lastReportAt: history?.latest.at ?? null,
    buildingsKnown: history?.buildings !== undefined,
    hoursAway,
    score: expected / (hoursAway + settings.extraHours),
  };
}

/** What a known village is expected to hold at a moment, after the age discount. */
function expectedAt(
  model: FarmModel,
  history: VillageHistory,
  villageId: number,
  at: number,
): number {
  return expectationOf(model, history, villageId, at)?.expected ?? 0;
}

function toRanked(evaluation: Evaluation): RankedVillage {
  return {
    village: gameVillage(evaluation.village),
    playerId: evaluation.village.playerId,
    distance: round(evaluation.distance, 1),
    firstVisit: evaluation.firstVisit,
    expected: Math.round(evaluation.expected),
    claimed: Math.round(evaluation.claimed),
    estimate: evaluation.estimate === null ? null : Math.round(evaluation.estimate),
    confidence: evaluation.confidence === null ? null : round(evaluation.confidence, 2),
    lastReportAt: evaluation.lastReportAt,
    buildingsKnown: evaluation.buildingsKnown,
    wall: evaluation.wall,
    hoursAway: round(evaluation.hoursAway, 2),
    score: round(evaluation.score, 2),
  };
}

/**
 * Units of the group to carry `need`, filled in the group's order (the slowest last), from
 * what the pool has; as many as there are when they can't carry it all.
 */
function fill(pool: UnitCounts, group: UnitGroup, need: number, config: WorldConfig): UnitCounts {
  const units: UnitCounts = {};
  let capacity = 0;
  for (const unit of UNIT_GROUPS[group]) {
    const carry = config.units.find((info) => info.id === unit)?.carry ?? 0;
    const available = pool[unit] ?? 0;
    if (carry === 0 || available <= 0 || capacity >= need) continue;
    const count = Math.min(available, Math.ceil((need - capacity) / carry));
    units[unit] = count;
    capacity += count * carry;
  }
  return units;
}

/** Minutes a square at the pace of the slowest of these units; undefined for none. */
function slowestOf(units: UnitCounts, config: WorldConfig): number | undefined {
  let slowest: number | undefined;
  for (const [unit, count] of Object.entries(units)) {
    if (count <= 0) continue;
    const speed = config.units.find((info) => info.id === unit)?.speed;
    if (speed !== undefined && (slowest === undefined || speed > slowest)) slowest = speed;
  }
  return slowest;
}

function onlyGroup(units: UnitCounts, group: UnitGroup): UnitCounts {
  return Object.fromEntries(
    Object.entries(units).filter(([unit, count]) => count > 0 && UNIT_GROUPS[group].includes(unit)),
  );
}

function addUnits(a: UnitCounts, b: UnitCounts): UnitCounts {
  const sum = { ...a };
  for (const [unit, count] of Object.entries(b)) sum[unit] = (sum[unit] ?? 0) + count;
  return sum;
}

function distanceBetween(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function gameVillage({ id, name, x, y }: MapVillage): GameVillage {
  return { id, name, x, y };
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
