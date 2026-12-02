import { z } from 'zod';
import { WorldIdSchema } from './map';

/** Unit counts by the game's unit id ("spear", "light", …). A unit that isn't listed is 0. */
export const UnitCountsSchema = z.record(z.string(), z.int().nonnegative());
export type UnitCounts = z.infer<typeof UnitCountsSchema>;

export const RESOURCES = ['wood', 'stone', 'iron'] as const;
export type Resource = (typeof RESOURCES)[number];

/** Wood, clay (the game's "stone") and iron. */
export const ResourcesSchema = z.object({
  wood: z.int().nonnegative(),
  stone: z.int().nonnegative(),
  iron: z.int().nonnegative(),
});
export type Resources = z.infer<typeof ResourcesSchema>;

/** A village as the game's pages name it. */
export const GameVillageSchema = z.object({
  id: z.int().positive(),
  name: z.string(),
  x: z.int(),
  y: z.int(),
});
export type GameVillage = z.infer<typeof GameVillageSchema>;

/** A unit on a world, from the world's public settings. */
export const UnitInfoSchema = z.object({
  /** The game's id, e.g. "spear". */
  id: z.string(),
  /** Minutes per square. */
  speed: z.number().positive(),
  /** How much one unit carries home. */
  carry: z.int().nonnegative(),
  /** Its strength in an attack. */
  attack: z.number().nonnegative(),
  /** How much of the farm one takes: its population. */
  pop: z.int().nonnegative(),
});
export type UnitInfo = z.infer<typeof UnitInfoSchema>;

/** A world's public settings that matter for farming. */
export const WorldConfigSchema = z.object({
  speed: z.number().positive(),
  unitSpeed: z.number().positive(),
  /** Whether the world has churches: troops outside their range fight at half strength. */
  church: z.boolean(),
  /**
   * Whether the world has relics: a battle in which at least 5% of the village's population
   * fought may find one, at most 2 a day.
   */
  relics: z.boolean(),
  /**
   * The points rule for attacks on players while the world is young: the attacker may have
   * at most `ratio` times the defender's points, until `until` (null when the world's start
   * isn't known: then it holds). Null where the world has no such rule.
   */
  attackRatio: z
    .object({ ratio: z.number().positive(), until: z.iso.datetime().nullable() })
    .nullable(),
  /**
   * An attack on a player must take at least this percent of the attacking village's points
   * in population ("Ograniczenie straszaków"); 0 where there is no such limit.
   */
  fakeLimit: z.number().nonnegative(),
  /** In the game's order. */
  units: z.array(UnitInfoSchema),
});
export type WorldConfig = z.infer<typeof WorldConfigSchema>;

export const SpyInfoSchema = z.object({
  /** What was left in the village; nothing left is all zeros ("nie ma"). */
  resources: ResourcesSchema.nullable(),
  /** Building levels by the game's id ("wood", "storage", "hide", …); one not listed is level 0. */
  buildings: z.record(z.string(), z.int().nonnegative()).nullable(),
  /** The village's own units away from it. */
  unitsAway: UnitCountsSchema.nullable(),
});
export type SpyInfo = z.infer<typeof SpyInfoSchema>;

/**
 * An attack report, as Druid read it. Whatever the report doesn't show is null. An attack
 * that took no scout, or whose scouts all died, has no spying at all, so what is left in
 * the village and its buildings are unknown; that is different from "nothing left".
 */
export const ReportSchema = z.object({
  id: z.int().positive(),
  /** When the battle happened. */
  at: z.iso.datetime(),
  /** The attacking village: one of the account's. */
  from: GameVillageSchema,
  target: GameVillageSchema,
  /** The target's owner; 0 for a barbarian village. */
  targetPlayerId: z.int().nonnegative(),
  /** The attacking units, and how many of them died. */
  sent: UnitCountsSchema,
  lost: UnitCountsSchema,
  /** The defending units and their losses; null when the report doesn't show them. */
  defender: z.object({ units: UnitCountsSchema, lost: UnitCountsSchema }).nullable(),
  /** What the army took, and how much it could have carried; null for scouting only. */
  loot: z
    .object({
      resources: ResourcesSchema,
      carried: z.int().nonnegative(),
      capacity: z.int().nonnegative(),
    })
    .nullable(),
  /** What the scouts saw; null when the report has no spying. */
  spy: SpyInfoSchema.nullable(),
});
export type Report = z.infer<typeof ReportSchema>;

/** A troop movement of one of the account's villages. */
export const CommandSchema = z.object({
  id: z.int().positive(),
  /** As the game names it: "attack", "return", "support", … */
  type: z.string(),
  /** The account's village the troops left, or are going back to. */
  villageId: z.int().positive(),
  /** The other end: the village attacked, or the one the troops are coming back from. */
  target: GameVillageSchema,
  /** The target's owner; 0 for a barbarian village. */
  targetPlayerId: z.int().nonnegative(),
  departedAt: z.iso.datetime(),
  arrivesAt: z.iso.datetime(),
  /** When an attack's troops are expected back home. */
  returnsAt: z.iso.datetime().nullable(),
  units: UnitCountsSchema,
});
export type Command = z.infer<typeof CommandSchema>;

/** One of the account's villages, with the units in it when Druid last read it. */
export const OwnVillageSchema = z.object({
  village: GameVillageSchema,
  /** Units in the village, ready to send. */
  home: UnitCountsSchema,
  /**
   * Whether its troops fight with faith: on a world with churches, only troops from
   * villages in a church's range fight at full strength. Null until read.
   */
  faith: z.boolean().nullable().default(null),
  /**
   * Its population as the game counts it: what its buildings and troops take of the farm.
   * Null until read.
   */
  population: z.int().nonnegative().nullable().default(null),
  /** Its points, as the game shows them. Null until read. */
  points: z.int().nonnegative().nullable().default(null),
  readAt: z.iso.datetime(),
});
export type OwnVillage = z.infer<typeof OwnVillageSchema>;

/**
 * How many of a unit a village may have out farming at once, set by the user: a number of
 * them, or a percent of all it has, at home and out (see {@link limitCount}).
 */
export const UnitLimitSchema = z.union([
  z.int().nonnegative().max(1_000_000),
  z.object({ percent: z.int().min(0).max(100) }),
]);
export type UnitLimit = z.infer<typeof UnitLimitSchema>;

/** Each unit's limit. A unit that isn't listed has no limit: all of them may farm. */
export const UnitLimitsSchema = z.record(z.string(), UnitLimitSchema);
export type UnitLimits = z.infer<typeof UnitLimitsSchema>;

/** How many units a limit lets farm, of a village that has `owned` of them in all. */
export function limitCount(limit: UnitLimit, owned: number): number {
  return typeof limit === 'number' ? limit : Math.round((owned * limit.percent) / 100);
}

/** What Druid last read in a world on one account. */
export const GameAccountSchema = z.object({
  username: z.string(),
  /** Null until the account has been read in this world. */
  readAt: z.iso.datetime().nullable(),
  villages: z.array(OwnVillageSchema),
  commands: z.array(CommandSchema),
  /** The farming limits of its villages, by village id. */
  limits: z.record(z.string(), UnitLimitsSchema),
});
export type GameAccount = z.infer<typeof GameAccountSchema>;

export const GameWorldSchema = z.object({
  world: WorldIdSchema,
  /** Null until read for the first time. */
  config: WorldConfigSchema.nullable(),
  accounts: z.array(GameAccountSchema),
});
export type GameWorld = z.infer<typeof GameWorldSchema>;

/** Asks Druid to read the game in a world on the account of this player. */
export const ReadGameRequestSchema = z.object({ username: z.string().min(1) });
export type ReadGameRequest = z.infer<typeof ReadGameRequestSchema>;

/** How much the units carry, with each unit's carry from the world's settings. */
export function carryCapacity(units: UnitCounts, config: WorldConfig): number {
  return config.units.reduce((total, unit) => total + (units[unit.id] ?? 0) * unit.carry, 0);
}

/** How much of the farm these units take: their population. */
export function populationOf(units: UnitCounts, config: WorldConfig): number {
  return config.units.reduce((total, unit) => total + (units[unit.id] ?? 0) * unit.pop, 0);
}

/**
 * The units that farm, in two groups that never mix, so an attack moves at its group's pace:
 * slow ones at about 20 minutes a square, fast ones at about 10. Within a group, units come
 * in the order an attack is filled with them; the slowest come last, since an attack moves
 * at its slowest unit's pace. Archers only exist on some worlds.
 */
export const GROUPS = ['slow', 'fast'] as const;
export type UnitGroup = (typeof GROUPS)[number];
export const UNIT_GROUPS: Record<UnitGroup, readonly string[]> = {
  slow: ['spear', 'axe', 'archer', 'sword'],
  fast: ['light', 'knight', 'marcher', 'heavy'],
};

/** Not part of either group: one goes with every attack while any are home. */
export const SCOUT = 'spy';

/** Why a village is left out of the farming plan, from its latest report. */
export const EXCLUSIONS = ['losses', 'defenders', 'wall'] as const;
export type Exclusion = (typeof EXCLUSIONS)[number];

/** An attack Druid would send now. */
export const PlannedAttackSchema = z.object({
  group: z.enum(GROUPS),
  village: GameVillageSchema,
  /** The village's owner; 0 for a barbarian village. */
  playerId: z.int().nonnegative(),
  /** In squares, from the account's village. */
  distance: z.number().nonnegative(),
  /** Druid has never had news of the village (only ever so for a lone scout). */
  firstVisit: z.boolean(),
  /** The wall the attack is made strong enough for, as a scout saw it. */
  wall: z.int().nonnegative(),
  /**
   * Whether a scout has seen the village's buildings, wall included: always so for a raid,
   * which only goes where they are up to date.
   */
  buildingsKnown: z.boolean(),
  /** What the attack is expected to bring back. */
  expected: z.int().nonnegative(),
  units: UnitCountsSchema,
  capacity: z.int().nonnegative(),
  arrivesAt: z.iso.datetime(),
  returnsAt: z.iso.datetime(),
  score: z.number().nonnegative(),
  /**
   * A lone scout, sent to see a target's buildings: its points changed since a scout last
   * saw them, or no scout has. Absent for a raid.
   */
  kind: z.literal('scout').optional(),
  /** Relic hunting: big enough that its battle may find a relic (see FarmPlan.relics). */
  relic: z.literal(true).optional(),
});
export type PlannedAttack = z.infer<typeof PlannedAttackSchema>;

/** A village as one unit group would rank it. */
export const RankedVillageSchema = z.object({
  village: GameVillageSchema,
  playerId: z.int().nonnegative(),
  distance: z.number().nonnegative(),
  /** Druid has never had news of the village. */
  firstVisit: z.boolean(),
  /**
   * What an attack arriving now plus the trip would bring back for the account, after the
   * age discount: what it would find, less what attacks on their way that get there later
   * would carry anyway (see claimed).
   */
  expected: z.int().nonnegative(),
  /** What attacks on their way that get there later would carry of what it would find. */
  claimed: z.int().nonnegative(),
  /**
   * What the village would hold, before the discount; null while nothing is known of it
   * (then it is expected to hold what a first attack typically brings).
   */
  estimate: z.int().nonnegative().nullable(),
  /** The discount for the age of the information, from 1 (fresh) down. */
  confidence: z.number().min(0).max(1).nullable(),
  lastReportAt: z.iso.datetime().nullable(),
  /** Whether a scout has seen its buildings; otherwise typical levels are assumed. */
  buildingsKnown: z.boolean(),
  /** Its wall, as a scout saw it. */
  wall: z.int().nonnegative(),
  /** There and back. */
  hoursAway: z.number().nonnegative(),
  /** Expected loot ÷ (hours away + the extra hour). */
  score: z.number().nonnegative(),
});
export type RankedVillage = z.infer<typeof RankedVillageSchema>;

export const ExcludedVillageSchema = z.object({
  village: GameVillageSchema,
  playerId: z.int().nonnegative(),
  distance: z.number().nonnegative(),
  reason: z.enum(EXCLUSIONS),
  /** The report that shows it. */
  reportId: z.int().positive(),
  reportAt: z.iso.datetime(),
});
export type ExcludedVillage = z.infer<typeof ExcludedVillageSchema>;

/** What the estimates rest on, measured from the account's reports. */
export const FarmModelSchema = z.object({
  /** After how many hours an estimate is worth half: other players farm the same villages. */
  halfLifeHours: z.number().positive(),
  /** How many reports it was measured on; 0 means the default is used. */
  comparisons: z.int().nonnegative(),
  /** What a first attack on a village typically brings back: where stale news tends to. */
  firstVisitHaul: z.int().nonnegative(),
  /** How many first attacks that was measured on; 0 means a default is used. */
  firstVisits: z.int().nonnegative(),
  /** The extra hours every trip counts for in the score (a setting). */
  extraHours: z.number().nonnegative(),
});
export type FarmModel = z.infer<typeof FarmModelSchema>;

/** A whitelisted player the points rule keeps the account from attacking now. */
export const OutOfRangeSchema = z.object({
  playerId: z.int().positive(),
  points: z.int().nonnegative(),
  /** The account may have at most this many times the player's points… */
  ratio: z.number().positive(),
  /** …until then; null when the world's start isn't known. */
  until: z.iso.datetime().nullable(),
});

/** Where relic hunting stands, as the plan starts from it. */
export const RelicHuntSchema = z.object({
  /** Relics the player found today, as the treasury last showed. */
  found: z.int().nonnegative(),
  /** The most a player can find in a day. */
  limit: z.int().positive(),
  /** The village's population, and the 5% of it an attack needs to qualify. */
  population: z.int().nonnegative(),
  needed: z.int().nonnegative(),
  /** An attack that big is on its way; the next goes once it has fought. */
  onTheWay: z.boolean(),
  /**
   * The battles with a chance at a relic since the chance last started over: at midnight,
   * or at the day's first find in an attack (`sinceFind`). Null where Druid didn't know the
   * village's population at one of them.
   */
  tries: z.object({ count: z.int().nonnegative(), sinceFind: z.boolean() }).nullable(),
});
export type RelicHunt = z.infer<typeof RelicHuntSchema>;

/** Where Druid would send the account's units now, and why. Nothing is sent from it yet. */
export const FarmPlanSchema = z.object({
  generatedAt: z.iso.datetime(),
  /** The account's village the plan starts from. */
  village: GameVillageSchema,
  /** The units at home, which the attacks are made from. */
  home: UnitCountsSchema,
  /** Whether the village's troops fight with faith; without it, at half strength. */
  faith: z.boolean(),
  attacks: z.array(PlannedAttackSchema),
  /** The best villages for each group, whether or not units are home. */
  ranking: z.object({ slow: z.array(RankedVillageSchema), fast: z.array(RankedVillageSchema) }),
  /** Known villages expected to hold less than the minimum haul. */
  dry: z.int().nonnegative(),
  excluded: z.array(ExcludedVillageSchema),
  model: FarmModelSchema,
  /**
   * Scouting, which keeps the targets' buildings up to date: how far it reaches, and the
   * targets in reach waiting for a scout. Raids only go where the buildings are up to date.
   */
  scouting: z.object({
    /** How far the villages farmed regularly (raided twice in a day) reach, in squares. */
    farmed: z.number().nonnegative(),
    /**
     * How far scouting reaches: that, or the nearest target before any village is farmed
     * regularly, and the scouting width beyond.
     */
    reach: z.number().nonnegative(),
    /** Targets within reach. */
    villages: z.int().nonnegative(),
    /**
     * Of those, the ones waiting for a scout, which no raid goes to meanwhile: their points
     * changed since a scout last saw their buildings, or no scout has seen them.
     */
    due: z.int().nonnegative(),
    /** Lone scouts out now. */
    scoutsOut: z.int().nonnegative(),
  }),
  /** Whitelisted players the points rule keeps the account from attacking: not planned. */
  outOfRange: z.array(OutOfRangeSchema),
  /**
   * Relic hunting, a setting for worlds with relics: one attack at a time with at least 5%
   * of the village's population, until the day's relics are found. Null while it is off.
   */
  relics: RelicHuntSchema.extend({
    /**
     * While no group can make the relic's attack with the units at home: the attack's units,
     * of the group that will have them all home soonest, kept home as they come back, and
     * when they will all be there. Null when the plan has the attack, or when no group can
     * make one with the units it may farm with.
     */
    gathering: z
      .object({ group: z.enum(GROUPS), units: UnitCountsSchema, at: z.iso.datetime() })
      .nullable(),
  }).nullable(),
});
export type FarmPlan = z.infer<typeof FarmPlanSchema>;
export type RelicPlan = NonNullable<FarmPlan['relics']>;
export type OutOfRange = FarmPlan['outOfRange'][number];

export const WhitelistedPlayerSchema = z.object({
  id: z.int().positive(),
  name: z.string(),
  /** As the map last showed; null where it doesn't know the player. */
  points: z.int().nonnegative().nullable(),
});
export type WhitelistedPlayer = z.infer<typeof WhitelistedPlayerSchema>;

export const GamePlanSchema = z.object({
  world: WorldIdSchema,
  /** A plan for each account playing the world; null until its game has been read. */
  accounts: z.array(z.object({ username: z.string(), plan: FarmPlanSchema.nullable() })),
  /** Players whose villages may be attacked, added by the user. */
  whitelist: z.array(WhitelistedPlayerSchema),
});
export type GamePlan = z.infer<typeof GamePlanSchema>;

export const WhitelistRequestSchema = z.object({ name: z.string().trim().min(1) });
export type WhitelistRequest = z.infer<typeof WhitelistRequestSchema>;

export const WhitelistSchema = z.object({ whitelist: z.array(WhitelistedPlayerSchema) });
export type Whitelist = z.infer<typeof WhitelistSchema>;

/** What Druid expects a village of the map holds now. */
export const VillageEstimateSchema = z.object({
  /** Druid has never had news of the village. */
  firstVisit: z.boolean(),
  /** After the age discount; while nothing is known, what a first attack typically brings. */
  expected: z.int().nonnegative(),
  /** Before it; null while nothing is known of what it holds. */
  estimate: z.int().nonnegative().nullable(),
  resources: ResourcesSchema.nullable(),
  confidence: z.number().min(0).max(1).nullable(),
  /** Production an hour, from its buildings. */
  perHour: z.int().nonnegative(),
  buildingsKnown: z.boolean(),
  lastReportAt: z.iso.datetime().nullable(),
  excluded: z.enum(EXCLUSIONS).nullable(),
});
export type VillageEstimate = z.infer<typeof VillageEstimateSchema>;

export const VillageReportsSchema = z.object({
  reports: z.array(ReportSchema),
  /** What the estimate predicted each report would find, by report id, before it arrived. */
  predictions: z.record(z.string(), z.int().nonnegative()),
  /** What the village holds now, as far as Druid can tell; null if it isn't farmed. */
  estimate: VillageEstimateSchema.nullable(),
});
export type VillageReports = z.infer<typeof VillageReportsSchema>;
