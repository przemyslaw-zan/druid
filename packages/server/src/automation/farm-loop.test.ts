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
      paused: false,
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

  it('marks, for the stats, when a sending loop stops: paused, off, or Druid closing', async () => {
    const { loop, games } = await setup();
    // A dry run sends nothing, so it has nothing to mark.
    loop.setMode('pl236', 'Gracz_1', 'dry');
    loop.setMode('pl236', 'Gracz_1', 'off');
    expect(stops(games)).toBe(0);

    loop.setMode('pl236', 'Gracz_1', 'live');
    await untilStatus(loop, (status) => status.lastCycle !== null);
    loop.setPaused('pl236', 'Gracz_1', true);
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

  it('picks up a loop that was on when Druid last stopped, unless it was paused', async () => {
    const { loop, games, cycles } = await setup();
    const store = games.store('pl236');
    store.saveFarmLoop('Gracz_1', { mode: 'dry', paused: true, error: null, lastCycle: null });
    await loop.start();
    expect(loop.status('pl236', 'Gracz_1')).toMatchObject({ state: 'paused', nextAt: null });

    store.saveFarmLoop('Gracz_1', { mode: 'dry', paused: false, error: null, lastCycle: null });
    await loop.start();

    await untilStatus(loop, (status) => status.lastCycle !== null);
    expect(cycles()).toBe(1);
  });

  it('starts no cycle while paused, and one at once when resumed', async () => {
    const { loop, cycles } = await setup();
    loop.setMode('pl236', 'Gracz_1', 'live');
    await untilStatus(loop, (status) => status.lastCycle !== null);

    expect(loop.setPaused('pl236', 'Gracz_1', true)).toMatchObject({
      mode: 'live',
      paused: true,
      state: 'paused',
      nextAt: null,
    });
    expect(cycles()).toBe(1);

    expect(loop.setPaused('pl236', 'Gracz_1', false)).toMatchObject({
      paused: false,
      state: 'waiting',
      nextReason: { key: 'farm.nextReason.resumed' },
    });
    await untilStatus(loop, () => cycles() === 2);
  });

  it('lets a cycle in progress see the pause, and starts none after it', async () => {
    let finish = () => {};
    const seen: boolean[] = [];
    const { loop, cycles } = await setup((hooks) => async () => {
      await new Promise<void>((resolve) => (finish = resolve));
      seen.push(hooks.paused());
      hooks.done(result({ next: { at: new Date(Date.now()), reason: 'heartbeat' } }));
    });
    loop.setMode('pl236', 'Gracz_1', 'live');
    await untilStatus(loop, (status) => status.state === 'running');

    loop.setPaused('pl236', 'Gracz_1', true);
    finish();

    await untilStatus(loop, (status) => status.state === 'paused');
    expect(seen).toEqual([true]);
    expect(cycles()).toBe(1);
  });

  it('ends a pause when the loop is turned off or on again', async () => {
    const { loop } = await setup();
    loop.setMode('pl236', 'Gracz_1', 'dry');
    loop.setPaused('pl236', 'Gracz_1', true);

    expect(loop.setMode('pl236', 'Gracz_1', 'off')).toMatchObject({ paused: false, state: 'off' });
  });
});
