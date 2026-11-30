import { readdir } from 'node:fs/promises';
import type { RunEvent } from '@druid/shared';
import { describe, expect, it } from 'vitest';
import { readJsonLines, useTempDir } from '../../test/helpers';
import { dataPaths, runPaths } from './paths';
import { RunStore } from './run-store';

const tempDir = useTempDir();
const runId = '20261126-100000-abcd';

function setup() {
  const errors: unknown[] = [];
  const paths = dataPaths(tempDir());
  return { paths, errors, store: new RunStore(paths, (error) => errors.push(error)) };
}

describe('RunStore', () => {
  it('creates the run folder with a screenshots folder', async () => {
    const { store, paths } = setup();

    const run = await store.createRun(runId);

    expect(run).toEqual(runPaths(paths, runId));
    expect(await readdir(run.dir)).toEqual(['screenshots']);
  });

  it('appends events in the order they were emitted, without waiting for each write', async () => {
    const { store, paths, errors } = setup();
    await store.createRun(runId);

    for (let seq = 0; seq < 100; seq++) {
      const event: RunEvent = {
        seq,
        ts: '2026-11-26T10:00:00.000Z',
        type: 'log',
        runId,
        level: 'info',
        message: { key: 'logs.noWorlds' },
      };
      void store.appendEvent(runId, event);
    }
    await store.flush();

    const lines = await readJsonLines(runPaths(paths, runId).eventsFile);
    expect(lines.map((line) => (line as RunEvent).seq)).toEqual([...Array(100).keys()]);
    expect(errors).toEqual([]);
  });

  it('reports a failed write and carries on with the next one', async () => {
    const { store, paths, errors } = setup();
    const event = (seq: number): RunEvent => ({
      seq,
      ts: '2026-11-26T10:00:00.000Z',
      type: 'screenshot',
      runId,
      url: '/x.png',
    });

    await store.appendEvent(runId, event(0)); // The run folder doesn't exist yet.
    await store.createRun(runId);
    await store.appendEvent(runId, event(1));

    expect(errors).toHaveLength(1);
    expect(await readJsonLines(runPaths(paths, runId).eventsFile)).toEqual([event(1)]);
  });
});
