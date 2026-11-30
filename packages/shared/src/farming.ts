import { z } from 'zod';
import { RunOutcomeSchema } from './events';
import { PlannedAttackSchema, UnitCountsSchema, UnitLimitsSchema } from './game';
import { translationKey } from './i18n';
import { WorldIdSchema } from './map';
import { MessageSchema } from './message';

/**
 * What the farming loop does on an account in a world: nothing, a dry run that takes every
 * attack as far as the game's confirmation page and no further, or sending.
 */
export const FARM_MODES = ['off', 'dry', 'live'] as const;
export const FarmModeSchema = z.enum(FARM_MODES);
export type FarmMode = z.infer<typeof FarmModeSchema>;

/** A mode the loop runs in. */
export const CycleModeSchema = z.enum(['dry', 'live']);
export type CycleMode = z.infer<typeof CycleModeSchema>;

/**
 * How an attack went: sent; taken as far as the confirmation page in a dry run; left out
 * at the last moment because the game showed something the plan didn't expect; or failed.
 */
export const ATTEMPT_OUTCOMES = ['sent', 'dry', 'skipped', 'failed'] as const;
export const AttemptOutcomeSchema = z.enum(ATTEMPT_OUTCOMES);
export type AttemptOutcome = z.infer<typeof AttemptOutcomeSchema>;

/** What the game's confirmation page showed right before sending. */
export const ConfirmationSchema = z.object({
  /** The target's owner as the game sees it at that moment; 0 for a barbarian village. */
  playerId: z.int().nonnegative(),
  /** The trip one way, in seconds, as the game works it out. */
  durationSeconds: z.int().positive(),
  /** In percent: 100 against barbarian villages. */
  morale: z.number().nonnegative(),
  /** "Siła w walce jako agresor", in percent: 100 with faith, 50 without. */
  strength: z.number().nonnegative(),
});
export type Confirmation = z.infer<typeof ConfirmationSchema>;

/** One attack of the farming loop, and later what it brought back. */
export const AttemptSchema = z.object({
  id: z.int().positive(),
  /** The run (data/runs/<runId>) whose farm.json holds why it was planned. */
  runId: z.string(),
  username: z.string(),
  outcome: AttemptOutcomeSchema,
  /** Why it was skipped or failed. */
  reason: MessageSchema.nullable(),
  /** When Druid sent it, or got to its confirmation page. */
  at: z.iso.datetime(),
  /** The account's village it went from. */
  villageId: z.int().positive(),
  /** As planned: target, units, expected loot, score. */
  attack: PlannedAttackSchema,
  /** Null when it didn't get that far. */
  confirmation: ConfirmationSchema.nullable(),
  /** The game's command, once sent. */
  commandId: z.int().positive().nullable(),
  /** The game's times: from the rally point once sent, or what they would have been. */
  arrivesAt: z.iso.datetime().nullable(),
  returnsAt: z.iso.datetime().nullable(),
  /** What it brought back, from its report once read. */
  report: z
    .object({
      id: z.int().positive(),
      at: z.iso.datetime(),
      carried: z.int().nonnegative(),
      capacity: z.int().nonnegative(),
      lost: UnitCountsSchema,
    })
    .nullable(),
});
export type Attempt = z.infer<typeof AttemptSchema>;

/** The last cycle of the loop: one run that read the game and sent (or tried) attacks. */
export const FarmCycleSummarySchema = z.object({
  runId: z.string(),
  mode: CycleModeSchema,
  endedAt: z.iso.datetime(),
  outcome: RunOutcomeSchema,
  sent: z.int().nonnegative(),
  /** Taken to the confirmation page in a dry run. */
  tried: z.int().nonnegative(),
  skipped: z.int().nonnegative(),
});
export type FarmCycleSummary = z.infer<typeof FarmCycleSummarySchema>;

/** The farming loop of one account in one world. */
export const FarmStatusSchema = z.object({
  mode: FarmModeSchema,
  /**
   * Paused by the user, e.g. to look at the game in Druid's window: no new cycles, and one
   * in progress stops after its current attack. The mode stays for when it is resumed.
   */
  paused: z.boolean(),
  /** Waiting for its next cycle, in one, paused, or doing nothing because it is off. */
  state: z.enum(['off', 'waiting', 'running', 'paused']),
  nextAt: z.iso.datetime().nullable(),
  /** Why the next cycle is then. */
  nextReason: MessageSchema.nullable(),
  /** Why the loop turned itself off, e.g. the game's bot check; null otherwise. */
  error: MessageSchema.nullable(),
  lastCycle: FarmCycleSummarySchema.nullable(),
});
export type FarmStatus = z.infer<typeof FarmStatusSchema>;

export const FarmingSchema = z.object({
  world: WorldIdSchema,
  accounts: z.array(
    z.object({
      username: z.string(),
      status: FarmStatusSchema,
      /** The loop's latest attacks, newest first. */
      recent: z.array(AttemptSchema),
    }),
  ),
});
export type Farming = z.infer<typeof FarmingSchema>;

/** One day of the farming loop's work, by Polish time (the game's). */
export const FarmDaySchema = z.object({
  /** e.g. "2026-11-28" */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** Loot in that day's reports: of Druid's attacks, and of the player's own. */
  loot: z.object({ druid: z.int().nonnegative(), manual: z.int().nonnegative() }),
  /** Druid's attacks whose battles were that day, what they carried and could have. */
  attacks: z.int().nonnegative(),
  carried: z.int().nonnegative(),
  capacity: z.int().nonnegative(),
  /** How long the loop was on and sending that day, in hours. */
  runningHours: z.number().nonnegative(),
  /**
   * Meanwhile: carrying capacity × hours out on Druid's attacks, and of every unit it could
   * use, at home or out. Their ratio is how much of the time the units were out farming.
   */
  farmingHours: z.number().nonnegative(),
  allottedHours: z.number().nonnegative(),
});
export type FarmDay = z.infer<typeof FarmDaySchema>;

export const FarmStatsSchema = z.object({
  world: WorldIdSchema,
  /** Each account's days, oldest first, up to today. */
  accounts: z.array(z.object({ username: z.string(), days: z.array(FarmDaySchema) })),
});
export type FarmStats = z.infer<typeof FarmStatsSchema>;

/** Changes an account's farming loop: its mode, whether it is paused, or both. */
export const FarmingRequestSchema = z
  .object({
    username: z.string().min(1),
    mode: FarmModeSchema.optional(),
    paused: z.boolean().optional(),
  })
  .refine((request) => request.mode !== undefined || request.paused !== undefined, {
    message: translationKey('validation.invalid'),
  });
export type FarmingRequest = z.infer<typeof FarmingRequestSchema>;

export const UnitLimitsRequestSchema = z.object({ limits: UnitLimitsSchema });
export type UnitLimitsRequest = z.infer<typeof UnitLimitsRequestSchema>;
