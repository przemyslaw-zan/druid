import { message, type FarmStatus } from '@druid/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { useTempDir } from '../../test/helpers';
import { UserFacingError } from '../errors';
import { GameStores } from '../game/game-store';
import { AccountStore } from '../storage/account-store';
import { dataPaths } from '../storage/paths';
import { RunStore } from '../storage/run-store';
import { SettingsStore } from '../storage/settings-store';
import { RunController, type Job } from './controller';
import type { CycleHooks, CycleResult } from './farm-cycle';
import { FarmLoop } from './farm-loop';

const tempDir = useTempDir();
const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

const HOUR = 3_600_000;
const VILLAGE = { id: 4762, name: 'Wioska barbarzyńska', x: 480, y: 541 };

/** A cycle that ends at once, saying the next one is an hour away. */
function finished(hooks: CycleHooks): Job {
  return () => {
    hooks.done(
      result({ next: { at: new Date(Date.now() + HOUR), reason: 'return', village: VILLAGE } }),
    );
    return Promise.resolve();
  };
}

function result(details: Partial<CycleResult> = {}): CycleResult {
  return {
    mode: 'live',
    sent: 2,
    tried: 0,
    skipped: 1,
    next: { at: new Date(Date.now() + HOUR), reason: 'heartbeat' },
    ...details,
  };
}

/** The loop for one saved account, with each cycle's run made by `cycle`. */
async function setup(cycle: (hooks: CycleHooks, count: number) => Job = finished) {
  const paths = dataPaths(tempDir());
  const settings = new SettingsStore(paths.settingsFile);
  const accounts = new AccountStore(paths.accountsFile, paths.profilesDir);
  const { profile } = accounts.newProfile();
  await accounts.save({
    username: 'Gracz_1',
    worlds: [{ id: 'pl236', name: 'Świat 236' }],
    profile,
  });
  const runStore = new RunStore(paths, (error) => console.error(error));
  const controller = new RunController({ settingsStore: settings, runStore });
  const games = new GameStores(paths.gameDir);
  let count = 0;
  const loop = new FarmLoop({
    controller,
    games,
    accounts,
    // Counted when it runs: a cycle that finds Druid busy doesn't.
    cycle: (target, hooks) => ({
      title: message('runs.farm', { world: target.worldName }),
      job: (ctx) => cycle(hooks, ++count)(ctx),
    }),
    delays: { start: 0, resume: 0, retry: 0, busy: 20, botCheckSolved: 0 },
  });
  cleanups.push(async () => {
    loop.close();
    await controller.stop();
    games.close();
  });
  return { loop, controller, games, cycles: () => count };
}

/** How many times the loop marked, for the stats, that it stopped sending. */
function stops(games: GameStores): number {
  return games
    .store('pl236')
    .farmSamples('Gracz_1')
    .filter((sample) => Object.keys(sample.allotted).length === 0).length;
}

function untilStatus(loop: FarmLoop, matches: (status: FarmStatus) => boolean) {
  return expect
    .poll(() => matches(loop.status('pl236', 'Gracz_1')), { timeout: 10_000 })
    .toBe(true);
}

describe('FarmLoop', () => {
  it('is off until the user turns it on', async () => {
    const { loop, cycles } = await setup();

    expect(loop.status('pl236', 'Gracz_1')).toEqual({
      mode: 'off',
      state: 'off',
      nextAt: null,
      nextReason: null,
      error: null,
      lastCycle: null,
    });
    expect(cycles()).toBe(0);
  });

  it('runs a cycle once turned on, then waits for the moment the cycle gave', async () => {
    const { loop, cycles } = await setup();

    loop.setMode('pl236', 'Gracz_1', 'live');
    await untilStatus(loop, (status) => status.lastCycle !== null);

    const status = loop.status('pl236', 'Gracz_1');
    expect(status).toMatchObject({
      mode: 'live',
      state: 'waiting',
      error: null,
      nextReason: {
        key: 'farm.nextReason.return',
        params: { village: 'Wioska barbarzyńska (480|541)' },
      },
      lastCycle: { mode: 'live', outcome: 'completed', sent: 2, tried: 0, skipped: 1 },
    });
    expect(Date.parse(status.nextAt!) - Date.now()).toBeGreaterThan(HOUR - 60_000);
    expect(cycles()).toBe(1);
  });

  it('stops waiting once turned off', async () => {
    const { loop } = await setup();
    loop.setMode('pl236', 'Gracz_1', 'dry');
    await untilStatus(loop, (status) => status.lastCycle !== null);

    expect(loop.setMode('pl236', 'Gracz_1', 'off')).toMatchObject({
      mode: 'off',
      state: 'off',
      nextAt: null,
    });
  });

  it('turns itself off when the user presses Stop during a cycle', async () => {
    const { loop, controller, games } = await setup(
      () => (ctx) =>
        new Promise((_, reject) => {
          ctx.signal.addEventListener('abort', () => reject(new Error('Stopped')));
        }),
    );
    loop.setMode('pl236', 'Gracz_1', 'live');
    await untilStatus(loop, (status) => status.state === 'running');

    await controller.stop();

    await untilStatus(loop, (status) => status.mode === 'off');
    expect(loop.status('pl236', 'Gracz_1')).toMatchObject({
      error: { key: 'farm.stoppedByUser' },
      lastCycle: { outcome: 'stopped' },
    });
    expect(stops(games)).toBe(1);
  });

  it('tries again after a failed cycle, and turns itself off after three in a row', async () => {
    const { loop, cycles } = await setup(() => () => Promise.reject(new Error('Timeout 30000ms')));

    loop.setMode('pl236', 'Gracz_1', 'live');

    await untilStatus(loop, (status) => status.mode === 'off');
    expect(cycles()).toBe(3);
    expect(loop.status('pl236', 'Gracz_1').error).toMatchObject({ key: 'errors.unexpected' });
  });

  it('turns itself off at once when only the user can help', async () => {
    const { loop, cycles, games } = await setup(
      () => () =>
        Promise.reject(new UserFacingError(message('errors.loggedOut', { username: 'Gracz_1' }))),
    );

    loop.setMode('pl236', 'Gracz_1', 'live');

    await untilStatus(loop, (status) => status.mode === 'off');
    expect(cycles()).toBe(1);
    expect(loop.status('pl236', 'Gracz_1').error).toEqual({
      key: 'errors.loggedOut',
      params: { username: 'Gracz_1' },
    });
    expect(stops(games)).toBe(1);
  });

  it('marks, for the stats, when a sending loop stops: turned off, or Druid closing', async () => {
    const { loop, games } = await setup();
    // A dry run sends nothing, so it has nothing to mark.
    loop.setMode('pl236', 'Gracz_1', 'dry');
    loop.setMode('pl236', 'Gracz_1', 'off');
    expect(stops(games)).toBe(0);

    loop.setMode('pl236', 'Gracz_1', 'live');
    await untilStatus(loop, (status) => status.lastCycle !== null);
    loop.setMode('pl236', 'Gracz_1', 'off');
    expect(stops(games)).toBe(1);
    // Stopped already.
    loop.setMode('pl236', 'Gracz_1', 'off');
    expect(stops(games)).toBe(1);

    loop.setMode('pl236', 'Gracz_1', 'live');
    loop.setMode('pl236', 'Gracz_1', 'dry');
    expect(stops(games)).toBe(2);
    loop.setMode('pl236', 'Gracz_1', 'live');
    loop.close();
    loop.close();
    expect(stops(games)).toBe(3);
  });

  it('carries on once the player has solved the game’s bot check', async () => {
    const { loop, cycles } = await setup((hooks, count) =>
      count === 1
        ? () => Promise.reject(new UserFacingError(message('errors.farmBotCheckSolved')))
        : finished(hooks),
    );

    loop.setMode('pl236', 'Gracz_1', 'live');

    await untilStatus(loop, (status) => status.lastCycle?.outcome === 'completed');
    expect(cycles()).toBe(2);
    expect(loop.status('pl236', 'Gracz_1')).toMatchObject({ mode: 'live', error: null });
  });

  it('waits for another task to finish first', async () => {
    const { loop, controller, cycles } = await setup();
    let finish = () => {};
    controller.start({
      title: message('runs.readGame', { world: 'Świat 236' }),
      job: () => new Promise<void>((resolve) => (finish = resolve)),
    });

    loop.setMode('pl236', 'Gracz_1', 'dry');
    await untilStatus(loop, (status) => status.nextReason?.key === 'farm.nextReason.busy');
    expect(cycles()).toBe(0);
    finish();

    await untilStatus(loop, (status) => status.lastCycle !== null);
    expect(cycles()).toBe(1);
  });

  it('turns off, at each launch, the loops that were on, keeping what they last did', async () => {
    const { loop, games, cycles } = await setup();
    const store = games.store('pl236');
    const lastCycle = {
      runId: '20261201-170000-abcd',
      mode: 'live' as const,
      endedAt: '2026-12-01T16:00:00.000Z',
      outcome: 'completed' as const,
      sent: 3,
      tried: 0,
      skipped: 0,
    };
    store.saveFarmLoop('Gracz_1', { mode: 'live', error: null, lastCycle });

    await loop.start();

    expect(loop.status('pl236', 'Gracz_1')).toMatchObject({
      mode: 'off',
      state: 'off',
      nextAt: null,
      lastCycle,
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(cycles()).toBe(0);
  });

  it('picks them up again after a restart in development', async () => {
    const { loop, games, cycles } = await setup();
    games.store('pl236').saveFarmLoop('Gracz_1', { mode: 'dry', error: null, lastCycle: null });

    await loop.start({ resume: true });

    await untilStatus(loop, (status) => status.lastCycle !== null);
    expect(cycles()).toBe(1);
    expect(loop.status('pl236', 'Gracz_1').mode).toBe('dry');
  });

  it('lets a cycle in progress see it turned off, and starts none after it', async () => {
    let finish = () => {};
    const seen: string[] = [];
    const { loop, cycles } = await setup((hooks) => async () => {
      await new Promise<void>((resolve) => (finish = resolve));
      seen.push(hooks.mode());
      hooks.done(result({ next: { at: new Date(Date.now()), reason: 'heartbeat' } }));
    });
    loop.setMode('pl236', 'Gracz_1', 'live');
    await untilStatus(loop, (status) => status.state === 'running');

    // The cycle isn't cut short: it stops before its next attack.
    expect(loop.setMode('pl236', 'Gracz_1', 'off')).toMatchObject({ state: 'running' });
    finish();

    await untilStatus(loop, (status) => status.state === 'off' && status.lastCycle !== null);
    expect(seen).toEqual(['off']);
    expect(cycles()).toBe(1);
  });

  it('tells a cycle in progress when Druid is closing', async () => {
    let finish = () => {};
    const seen: boolean[] = [];
    const { loop } = await setup((hooks) => async () => {
      seen.push(hooks.closing());
      await new Promise<void>((resolve) => (finish = resolve));
      seen.push(hooks.closing());
    });
    loop.setMode('pl236', 'Gracz_1', 'live');
    await untilStatus(loop, (status) => status.state === 'running');

    loop.close();
    finish();

    await expect.poll(() => seen).toEqual([false, true]);
  });
});
