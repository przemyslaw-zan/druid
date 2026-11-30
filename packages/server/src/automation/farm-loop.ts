// The farming loop: for each account the user turned it on for, one cycle after another,
// each at the moment the last one said (see farm-cycle.ts). Cycles are runs like any other,
// so they wait for the user's own tasks, and Stop ends farming too.
import {
  accountKey,
  message,
  type CycleMode,
  type FarmMode,
  type FarmStatus,
  type Message,
} from '@druid/shared';
import { stoppedSample, type FarmLoopState, type GameStores } from '../game/game-store';
import type { AccountStore } from '../storage/account-store';
import type { RunController, RunTask } from './controller';
import { nextCycleMessage, type CycleHooks, type CycleResult } from './farm-cycle';
import type { GameToRead } from './read-game';

export const FARM_DELAYS = {
  /** After Druid starts, before the first cycle of a loop that was on. */
  resume: 30_000,
  /** After the user turns the loop on. */
  start: 1_000,
  /** When another run is in progress. */
  busy: 30_000,
  /** After a cycle that failed. */
  retry: 5 * 60_000,
  /** After the player solved the game's bot check: they are there, so at once. */
  botCheckSolved: 5_000,
};

/** Failed cycles in a row after which the loop turns itself off. */
const MAX_FAILURES = 3;

/** Errors only the user can do something about: the loop turns itself off at once. */
const NEEDS_THE_USER = new Set([
  'errors.accountNotInWorld',
  'errors.botCheck',
  'errors.browserClosed',
  'errors.browserNotFound',
  'errors.farmBotCheck',
  'errors.loggedOut',
  'errors.wrongPlayer',
]);

export interface FarmLoopOptions {
  controller: RunController;
  games: GameStores;
  accounts: AccountStore;
  /** Builds one cycle's run. */
  cycle: (target: GameToRead, hooks: CycleHooks) => RunTask;
  now?: () => Date;
  delays?: Partial<typeof FARM_DELAYS>;
}

interface Loop {
  world: string;
  username: string;
  timer?: NodeJS.Timeout;
  nextAt: Date | null;
  nextReason: Message | null;
  running: boolean;
  failures: number;
}

export class FarmLoop {
  readonly #loops = new Map<string, Loop>();
  readonly #delays: typeof FARM_DELAYS;
  readonly #now: () => Date;
  #closed = false;

  constructor(private readonly options: FarmLoopOptions) {
    this.#delays = { ...FARM_DELAYS, ...options.delays };
    this.#now = options.now ?? (() => new Date());
  }

  /** Picks up the loops that were on when Druid last stopped. */
  async start(): Promise<void> {
    const accounts = await this.options.accounts.list().catch(() => []);
    for (const account of accounts) {
      for (const world of account.worlds) {
        const { mode, paused } = this.options.games.store(world.id).farmLoop(account.username);
        if (mode !== 'off' && !paused) {
          this.#schedule(
            world.id,
            account.username,
            this.#delays.resume,
            message('farm.nextReason.resume'),
          );
        }
      }
    }
  }

  /** Stops every timer; a cycle in progress is the controller's to stop. */
  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    for (const loop of this.#loops.values()) {
      clearTimeout(loop.timer);
      try {
        const store = this.options.games.store(loop.world);
        this.#stopped(loop.world, loop.username, store.farmLoop(loop.username));
      } catch {
        // Closing goes on: the stats then count the loop as running a little longer.
      }
    }
  }

  status(world: string, username: string): FarmStatus {
    const saved = this.options.games.store(world).farmLoop(username);
    const loop = this.#loops.get(keyOf(world, username));
    let state: FarmStatus['state'] = 'waiting';
    if (loop?.running) state = 'running';
    else if (saved.mode === 'off') state = 'off';
    else if (saved.paused) state = 'paused';
    return {
      mode: saved.mode,
      paused: saved.paused,
      state,
      nextAt: state === 'waiting' ? (loop?.nextAt?.toISOString() ?? null) : null,
      nextReason: state === 'waiting' ? (loop?.nextReason ?? null) : null,
      error: saved.error,
      lastCycle: saved.lastCycle,
    };
  }

  /**
   * Turns the loop on (dry or live) or off, which also ends a pause. A cycle in progress
   * follows the new mode from its next attack on.
   */
  setMode(world: string, username: string, mode: FarmMode): FarmStatus {
    const store = this.options.games.store(world);
    const before = store.farmLoop(username);
    store.saveFarmLoop(username, { ...before, mode, paused: false, error: null });
    if (mode !== 'live') this.#stopped(world, username, before);
    const loop = this.#loop(world, username);
    loop.failures = 0;
    if (mode === 'off') this.#unschedule(loop);
    else if (!loop.running) {
      this.#schedule(world, username, this.#delays.start, message('farm.nextReason.start'));
    }
    return this.status(world, username);
  }

  /**
   * Pauses the loop, e.g. while the player looks at the game in Druid's window, or resumes
   * it. A cycle in progress isn't cut short: it stops after its current attack.
   */
  setPaused(world: string, username: string, paused: boolean): FarmStatus {
    const store = this.options.games.store(world);
    const saved = store.farmLoop(username);
    store.saveFarmLoop(username, { ...saved, paused });
    if (paused) this.#stopped(world, username, saved);
    const loop = this.#loop(world, username);
    if (paused) this.#unschedule(loop);
    else if (saved.mode !== 'off' && !loop.running) {
      // The player may have changed the game meanwhile: the next cycle reads it first anyway.
      this.#schedule(world, username, this.#delays.start, message('farm.nextReason.resumed'));
    }
    return this.status(world, username);
  }

  #unschedule(loop: Loop): void {
    clearTimeout(loop.timer);
    loop.timer = undefined;
    loop.nextAt = null;
    loop.nextReason = null;
  }

  /**
   * Marks the moment a loop that was sending stopped (paused, turned off, Druid closing), so
   * the stats don't count the time after it as the loop's.
   */
  #stopped(world: string, username: string, before: FarmLoopState): void {
    if (before.mode !== 'live' || before.paused) return;
    this.options.games.store(world).saveFarmSample(username, stoppedSample(this.#now()));
  }

  #loop(world: string, username: string): Loop {
    const key = keyOf(world, username);
    let loop = this.#loops.get(key);
    if (!loop) {
      loop = { world, username, nextAt: null, nextReason: null, running: false, failures: 0 };
      this.#loops.set(key, loop);
    }
    return loop;
  }

  #schedule(world: string, username: string, delayMs: number, reason: Message): void {
    if (this.#closed) return;
    const loop = this.#loop(world, username);
    clearTimeout(loop.timer);
    loop.nextAt = new Date(this.#now().getTime() + delayMs);
    loop.nextReason = reason;
    loop.timer = setTimeout(() => void this.#cycle(world, username), Math.max(0, delayMs));
    loop.timer.unref();
  }

  async #cycle(world: string, username: string): Promise<void> {
    const loop = this.#loop(world, username);
    loop.timer = undefined;
    const store = this.options.games.store(world);
    const current = store.farmLoop(username);
    if (this.#closed || current.mode === 'off' || current.paused) return;
    const account = (await this.options.accounts.list().catch(() => [])).find(
      (saved) => accountKey(saved.username) === accountKey(username),
    );
    const played = account?.worlds.find((candidate) => candidate.id === world);
    if (!account || !played) {
      store.saveFarmLoop(username, {
        ...current,
        mode: 'off',
        error: message('errors.accountNotInWorld', { username, world }),
      });
      this.#stopped(world, username, current);
      return;
    }

    const cycleMode: CycleMode = store.farmLoop(username).mode === 'live' ? 'live' : 'dry';
    let result: CycleResult | undefined;
    const task = this.options.cycle(
      { username: account.username, world, worldName: played.name },
      {
        mode: () => store.farmLoop(username).mode,
        // Closing Druid stops a cycle like a pause: no new attacks.
        paused: () => this.#closed || store.farmLoop(username).paused,
        done: (finished) => {
          result = finished;
        },
      },
    );
    const started = this.options.controller.start(task);
    if (!started.started) {
      this.#schedule(world, username, this.#delays.busy, message('farm.nextReason.busy'));
      return;
    }
    loop.running = true;
    loop.nextAt = null;
    loop.nextReason = null;
    try {
      await this.options.controller.whenIdle();
    } finally {
      loop.running = false;
    }
    const lastRun = this.options.controller.status.lastRun;
    const saved = store.farmLoop(username);
    if (!lastRun || lastRun.runId !== started.runId) return;
    const lastCycle = {
      runId: started.runId,
      mode: result?.mode ?? cycleMode,
      endedAt: lastRun.endedAt,
      outcome: lastRun.outcome,
      sent: result?.sent ?? 0,
      tried: result?.tried ?? 0,
      skipped: result?.skipped ?? 0,
    };
    if (this.#closed) {
      store.saveFarmLoop(username, { ...saved, lastCycle });
      return;
    }

    // A paused loop starts nothing until it is resumed.
    const goesOn = saved.mode !== 'off' && !saved.paused;
    if (lastRun.outcome === 'completed' && result) {
      loop.failures = 0;
      store.saveFarmLoop(username, { ...saved, error: null, lastCycle });
      if (goesOn) {
        const delay = result.next.at.getTime() - this.#now().getTime();
        this.#schedule(world, username, delay, nextCycleMessage(result.next));
      }
      return;
    }
    if (lastRun.outcome === 'stopped') {
      // The user pressed Stop: that stops farming too, until they turn it on again.
      store.saveFarmLoop(username, {
        mode: 'off',
        paused: false,
        error: message('farm.stoppedByUser'),
        lastCycle,
      });
      this.#stopped(world, username, saved);
      loop.nextAt = null;
      return;
    }

    const error = lastRun.error ?? message('errors.unexpected', { detail: '' });
    if (error.key === 'errors.farmBotCheckSolved') {
      store.saveFarmLoop(username, { ...saved, error: null, lastCycle });
      if (goesOn) {
        this.#schedule(
          world,
          username,
          this.#delays.botCheckSolved,
          message('farm.nextReason.botCheckSolved'),
        );
      }
      return;
    }
    loop.failures++;
    if (NEEDS_THE_USER.has(error.key) || loop.failures >= MAX_FAILURES) {
      store.saveFarmLoop(username, { mode: 'off', paused: false, error, lastCycle });
      this.#stopped(world, username, saved);
      loop.nextAt = null;
      return;
    }
    store.saveFarmLoop(username, { ...saved, lastCycle });
    if (goesOn) {
      this.#schedule(world, username, this.#delays.retry, message('farm.nextReason.retry'));
    }
  }
}

function keyOf(world: string, username: string): string {
  return `${world}/${accountKey(username)}`;
}
