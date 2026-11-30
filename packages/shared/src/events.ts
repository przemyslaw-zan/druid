import { z } from 'zod';
import { MessageSchema } from './message';

export const RUN_OUTCOMES = ['completed', 'failed', 'stopped'] as const;
export const RunOutcomeSchema = z.enum(RUN_OUTCOMES);
export type RunOutcome = z.infer<typeof RunOutcomeSchema>;

/** `stopped` means the user pressed Stop while the step was running. */
export const StepStatusSchema = z.enum(['ok', 'failed', 'stopped']);
export type StepStatus = z.infer<typeof StepStatusSchema>;

export const LogLevelSchema = z.enum(['info', 'warn', 'error']);
export type LogLevel = z.infer<typeof LogLevelSchema>;

const eventBase = {
  /** Goes up by one for every event the server emits. Restarts at 0 with the server. */
  seq: z.int().nonnegative(),
  ts: z.iso.datetime(),
  runId: z.string(),
};

/**
 * What the automation reports while it works. Streamed to the UI and kept in each run's
 * events.jsonl. Texts are messages (translation keys), so the UI shows them in its language.
 */
export const RunEventSchema = z.discriminatedUnion('type', [
  z.object({ ...eventBase, type: z.literal('run_started'), title: MessageSchema }),
  z.object({ ...eventBase, type: z.literal('step_started'), step: MessageSchema }),
  z.object({
    ...eventBase,
    type: z.literal('step_finished'),
    step: MessageSchema,
    status: StepStatusSchema,
    durationMs: z.number().nonnegative(),
    error: MessageSchema.optional(),
  }),
  z.object({ ...eventBase, type: z.literal('log'), level: LogLevelSchema, message: MessageSchema }),
  z.object({ ...eventBase, type: z.literal('screenshot'), url: z.string() }),
  z.object({
    ...eventBase,
    type: z.literal('run_finished'),
    outcome: RunOutcomeSchema,
    error: MessageSchema.optional(),
  }),
]);

export type RunEvent = z.infer<typeof RunEventSchema>;
export type RunEventType = RunEvent['type'];

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** An event as the automation emits it, before the controller stamps `seq` and `ts`. */
export type RunEventInput = DistributiveOmit<RunEvent, 'seq' | 'ts'>;

export const RunStatusSchema = z.object({
  state: z.enum(['idle', 'running', 'stopping']),
  runId: z.string().nullable(),
  /** What the current run does, e.g. "Dodawanie konta jan". */
  title: MessageSchema.nullable(),
  startedAt: z.iso.datetime().nullable(),
  currentStep: MessageSchema.nullable(),
  lastRun: z
    .object({
      runId: z.string(),
      title: MessageSchema,
      outcome: RunOutcomeSchema,
      endedAt: z.iso.datetime(),
      error: MessageSchema.optional(),
    })
    .nullable(),
});

export type RunStatus = z.infer<typeof RunStatusSchema>;
export type RunState = RunStatus['state'];

export const IDLE_STATUS: RunStatus = {
  state: 'idle',
  runId: null,
  title: null,
  startedAt: null,
  currentStep: null,
  lastRun: null,
};
