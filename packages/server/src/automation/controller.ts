import {
  IDLE_STATUS,
  type LogLevel,
  type Message,
  type RunEvent,
  type RunEventInput,
  type RunOutcome,
  type RunStatus,
  type Settings,
} from '@druid/shared';
import { toUserMessage } from '../errors';
import { createRunId, type RunPaths } from '../storage/paths';
import type { RunStore } from '../storage/run-store';
import type { SettingsStore } from '../storage/settings-store';

/** What a job gets to work with during one run. */
export interface JobContext {
  readonly runId: string;
  readonly settings: Settings;
  readonly paths: RunPaths;
  /** Aborted when the user presses Stop. */
  readonly signal: AbortSignal;
  /** Runs a named step: shows it in the UI and the run log, and times it. */
  step<T>(name: Message, fn: () => Promise<T>): Promise<T>;
  log(level: LogLevel, message: Message): void;
  /** Tells the UI that a screenshot was saved as `paths.screenshotsDir/<file>`. */
  reportScreenshot(file: string): void;
}

/**
 * The work of one run. Throwing fails the run; throw a UserFacingError to tell the user
 * what went wrong in their terms.
 */
export type Job = (context: JobContext) => Promise<void>;

/** Something the user asked Druid to do, such as adding an account. */
export interface RunTask {
  /** Shown while it runs, e.g. "Dodawanie konta jan". */
  title: Message;
  job: Job;
}

export type StartResult = { started: true; runId: string } | { started: false; reason: 'busy' };

export interface RunListener {
  onEvent?(event: RunEvent): void;
  onStatus?(status: RunStatus): void;
}

export interface RunControllerOptions {
  settingsStore: Pick<SettingsStore, 'load'>;
  runStore: RunStore;
  now?: () => Date;
  /** How many recent events to replay to a UI that connects mid-run. */
  bufferSize?: number;
}

/** Runs one task at a time, records it, and tells listeners (the UI) what is happening. */
export class RunController {
  #status: RunStatus = IDLE_STATUS;
  #events: RunEvent[] = [];
  #seq = 0;
  readonly #listeners = new Set<RunListener>();
  #abort: AbortController | null = null;
  #current: Promise<void> = Promise.resolve();
  /** The run whose folder exists, so its events can be written to its log. */
  #persistedRunId: string | null = null;
  readonly #now: () => Date;
  readonly #bufferSize: number;

  constructor(private readonly options: RunControllerOptions) {
    this.#now = options.now ?? (() => new Date());
    this.#bufferSize = options.bufferSize ?? 500;
  }

  get status(): RunStatus {
    return this.#status;
  }

  recentEvents(): RunEvent[] {
    return [...this.#events];
  }

  subscribe(listener: RunListener): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  start(task: RunTask): StartResult {
    if (this.#status.state !== 'idle') return { started: false, reason: 'busy' };
    const startedAt = this.#now();
    const runId = createRunId(startedAt);
    const abort = new AbortController();
    this.#abort = abort;
    this.#setStatus({
      state: 'running',
      runId,
      title: task.title,
      startedAt: startedAt.toISOString(),
      currentStep: null,
      lastRun: this.#status.lastRun,
    });
    this.#current = this.#run(runId, task, abort.signal);
    return { started: true, runId };
  }

  /** Stops the current run, if any, and waits until it has wound down. */
  async stop(): Promise<void> {
    if (this.#status.state === 'running') {
      this.#setStatus({ ...this.#status, state: 'stopping' });
      this.#abort?.abort();
    }
    await this.#current;
  }

  /** Resolves when no run is in progress. */
  whenIdle(): Promise<void> {
    return this.#current;
  }

  async #run(runId: string, task: RunTask, signal: AbortSignal): Promise<void> {
    let outcome: RunOutcome = 'completed';
    let error: Message | undefined;
    try {
      const paths = await this.options.runStore.createRun(runId);
      this.#persistedRunId = runId;
      this.#emit({ type: 'run_started', runId, title: task.title });
      const settings = await this.options.settingsStore.load();
      await task.job(this.#context(runId, settings, paths, signal));
      if (signal.aborted) outcome = 'stopped';
    } catch (caught) {
      if (signal.aborted) {
        outcome = 'stopped';
      } else {
        outcome = 'failed';
        error = toUserMessage(caught);
      }
    }

    const detail = error === undefined ? {} : { error };
    this.#emit({ type: 'run_finished', runId, outcome, ...detail });
    // The run counts as over once its log is complete.
    await this.options.runStore.flush();
    this.#persistedRunId = null;
    this.#abort = null;
    this.#setStatus({
      ...IDLE_STATUS,
      lastRun: { runId, title: task.title, outcome, endedAt: this.#now().toISOString(), ...detail },
    });
  }

  #context(runId: string, settings: Settings, paths: RunPaths, signal: AbortSignal): JobContext {
    return {
      runId,
      settings,
      paths,
      signal,
      step: async <T>(name: Message, fn: () => Promise<T>): Promise<T> => {
        this.#setStatus({ ...this.#status, currentStep: name });
        this.#emit({ type: 'step_started', runId, step: name });
        const started = performance.now();
        try {
          const result = await fn();
          const durationMs = elapsedSince(started);
          this.#emit({ type: 'step_finished', runId, step: name, status: 'ok', durationMs });
          return result;
        } catch (caught) {
          const durationMs = elapsedSince(started);
          this.#emit(
            signal.aborted
              ? { type: 'step_finished', runId, step: name, status: 'stopped', durationMs }
              : {
                  type: 'step_finished',
                  runId,
                  step: name,
                  status: 'failed',
                  durationMs,
                  error: toUserMessage(caught),
                },
          );
          throw caught;
        }
      },
      log: (level, message) => this.#emit({ type: 'log', runId, level, message }),
      reportScreenshot: (file) =>
        this.#emit({ type: 'screenshot', runId, url: `/api/runs/${runId}/screenshots/${file}` }),
    };
  }

  #emit(input: RunEventInput): void {
    const event: RunEvent = { ...input, seq: this.#seq++, ts: this.#now().toISOString() };
    this.#events.push(event);
    if (this.#events.length > this.#bufferSize) {
      this.#events.splice(0, this.#events.length - this.#bufferSize);
    }
    if (event.runId === this.#persistedRunId) {
      void this.options.runStore.appendEvent(event.runId, event);
    }
    for (const listener of this.#listeners) {
      try {
        listener.onEvent?.(event);
      } catch (caught) {
        console.error('A run listener failed:', caught);
      }
    }
  }

  #setStatus(status: RunStatus): void {
    this.#status = status;
    for (const listener of this.#listeners) {
      try {
        listener.onStatus?.(status);
      } catch (caught) {
        console.error('A run listener failed:', caught);
      }
    }
  }
}

function elapsedSince(start: number): number {
  return Math.round(performance.now() - start);
}
