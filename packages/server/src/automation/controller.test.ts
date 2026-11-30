import { mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { defaultSettings, message, type RunEvent } from '@druid/shared';
import { describe, expect, it } from 'vitest';
import { readJsonLines, useTempDir } from '../../test/helpers';
import { UserFacingError } from '../errors';
import { dataPaths, runPaths } from '../storage/paths';
import { RunStore } from '../storage/run-store';
import { SettingsStore } from '../storage/settings-store';
import { RunController, type Job, type RunTask, type StartResult } from './controller';

const tempDir = useTempDir();
const NOW = new Date('2026-11-26T10:00:00.000Z');
const TITLE = message('runs.addAccount');

function task(job: Job): RunTask {
  return { title: TITLE, job };
}

function setup(options: { bufferSize?: number } = {}) {
  const paths = dataPaths(tempDir());
  const writeErrors: unknown[] = [];
  const controller = new RunController({
    settingsStore: new SettingsStore(paths.settingsFile),
    runStore: new RunStore(paths, (error) => writeErrors.push(error)),
    now: () => NOW,
    ...options,
  });
  const events: RunEvent[] = [];
  controller.subscribe({ onEvent: (event) => events.push(event) });
  return { controller, events, paths, writeErrors };
}

function runIdOf(result: StartResult): string {
  if (!result.started) throw new Error(`Run did not start: ${result.reason}`);
  return result.runId;
}

describe('RunController', () => {
  it('runs the job, and reports and records every step', async () => {
    const { controller, events, paths, writeErrors } = setup();
    let settingsSeen: unknown;

    const runId = runIdOf(
      controller.start(
        task(async (ctx) => {
          settingsSeen = ctx.settings;
          await ctx.step(message('steps.waitForLogin'), () =>
            Promise.resolve(ctx.log('info', message('logs.noWorlds'))),
          );
        }),
      ),
    );
    expect(controller.status).toMatchObject({ state: 'running', runId, title: TITLE });
    await controller.whenIdle();

    expect(events.map((event) => event.type)).toEqual([
      'run_started',
      'step_started',
      'log',
      'step_finished',
      'run_finished',
    ]);
    expect(events.map((event) => event.seq)).toEqual([0, 1, 2, 3, 4]);
    expect(events[0]).toMatchObject({ type: 'run_started', title: TITLE });
    expect(settingsSeen).toEqual(defaultSettings());
    expect(controller.status).toEqual({
      state: 'idle',
      runId: null,
      title: null,
      startedAt: null,
      currentStep: null,
      lastRun: { runId, title: TITLE, outcome: 'completed', endedAt: NOW.toISOString() },
    });
    expect(await readJsonLines(runPaths(paths, runId).eventsFile)).toEqual(events);
    expect(writeErrors).toEqual([]);
  });

  it('shows the step in progress in the status', async () => {
    const { controller } = setup();
    let duringStep: unknown;

    controller.start(
      task(async (ctx) => {
        await ctx.step(message('steps.waitForLogin'), () => {
          duringStep = controller.status.currentStep;
          return Promise.resolve();
        });
      }),
    );
    await controller.whenIdle();

    expect(duringStep).toEqual({ key: 'steps.waitForLogin' });
  });

  it('refuses to start a second run while one is active', async () => {
    const { controller } = setup();

    expect(controller.start(task(() => sleep(20))).started).toBe(true);
    expect(controller.start(task(() => sleep(20)))).toEqual({ started: false, reason: 'busy' });
    await controller.whenIdle();
    expect(controller.start(task(() => sleep(20))).started).toBe(true);
    await controller.whenIdle();
  });

  it('fails the run with the user-facing reason that ended it', async () => {
    const { controller, events } = setup();
    const reason = message('errors.loginTimedOut', { minutes: 15 });

    controller.start(
      task(async (ctx) => {
        await ctx.step(message('steps.waitForLogin'), () =>
          Promise.reject(new UserFacingError(reason)),
        );
      }),
    );
    await controller.whenIdle();

    expect(controller.status.lastRun).toMatchObject({ outcome: 'failed', error: reason });
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'step_finished', status: 'failed', error: reason }),
    );
    expect(events.at(-1)).toMatchObject({ type: 'run_finished', outcome: 'failed', error: reason });
  });

  it('reports other errors as unexpected, with their technical detail', async () => {
    const { controller } = setup();

    controller.start(task(() => Promise.reject(new Error('Site is down'))));
    await controller.whenIdle();

    expect(controller.status.lastRun?.error).toEqual({
      key: 'errors.unexpected',
      params: { detail: 'Site is down' },
    });
  });

  it('stops a run when asked and reports it as stopped, not failed', async () => {
    const { controller, events } = setup();
    let stepStarted!: () => void;
    const started = new Promise<void>((resolve) => (stepStarted = resolve));

    controller.start(
      task(async (ctx) => {
        await ctx.step(message('steps.waitForLogin'), () => {
          stepStarted();
          return sleep(60_000, undefined, { signal: ctx.signal });
        });
      }),
    );
    await started;
    const stopping = controller.stop();
    expect(controller.status.state).toBe('stopping');
    await stopping;

    expect(controller.status.lastRun).toMatchObject({ outcome: 'stopped' });
    expect(controller.status.lastRun?.error).toBeUndefined();
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'step_finished', status: 'stopped' }),
    );
  });

  it('fails the run, explaining why, when the settings file is broken', async () => {
    const { controller, paths } = setup();
    await mkdir(path.dirname(paths.settingsFile), { recursive: true });
    await writeFile(paths.settingsFile, 'nope');
    let jobRan = false;

    const runId = runIdOf(controller.start(task(() => Promise.resolve(void (jobRan = true)))));
    await controller.whenIdle();

    expect(jobRan).toBe(false);
    expect(controller.status.lastRun).toMatchObject({
      outcome: 'failed',
      error: { key: 'errors.settingsFileInvalid', params: { path: paths.settingsFile } },
    });
    expect(await readdir(runPaths(paths, runId).dir)).toContain('events.jsonl');
  });

  it('keeps the most recent events for clients that connect later', async () => {
    const { controller } = setup({ bufferSize: 3 });

    controller.start(
      task((ctx) => {
        for (let i = 0; i < 5; i++) ctx.log('info', message('logs.noWorlds'));
        return Promise.resolve();
      }),
    );
    await controller.whenIdle();

    const recent = controller.recentEvents();
    expect(recent).toHaveLength(3);
    expect(recent.at(-1)?.type).toBe('run_finished');
  });

  it('points screenshot events at the API', async () => {
    const { controller, events } = setup();

    const runId = runIdOf(
      controller.start(task((ctx) => Promise.resolve(ctx.reportScreenshot('final.png')))),
    );
    await controller.whenIdle();

    expect(events).toContainEqual(
      expect.objectContaining({
        type: 'screenshot',
        url: `/api/runs/${runId}/screenshots/final.png`,
      }),
    );
  });

  it('stops notifying a listener after it unsubscribes', async () => {
    const { controller } = setup();
    const seen: string[] = [];
    const unsubscribe = controller.subscribe({ onStatus: (status) => seen.push(status.state) });

    controller.start(task(async () => {}));
    await controller.whenIdle();
    unsubscribe();
    controller.start(task(async () => {}));
    await controller.whenIdle();

    expect(seen).toEqual(['running', 'idle']);
  });
});
