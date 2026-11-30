import { appendFile, mkdir } from 'node:fs/promises';
import type { RunEvent } from '@druid/shared';
import { runPaths, type DataPaths, type RunPaths } from './paths';

/**
 * Writes what a run produces into its folder. Event lines go through one queue, so they
 * land in the order they were emitted even though callers don't wait for each write.
 */
export class RunStore {
  #queue: Promise<void> = Promise.resolve();

  constructor(
    readonly paths: DataPaths,
    private readonly onWriteError: (error: unknown) => void,
  ) {}

  async createRun(runId: string): Promise<RunPaths> {
    const run = runPaths(this.paths, runId);
    await mkdir(run.screenshotsDir, { recursive: true });
    return run;
  }

  appendEvent(runId: string, event: RunEvent): Promise<void> {
    const file = runPaths(this.paths, runId).eventsFile;
    const line = `${JSON.stringify(event)}\n`;
    this.#queue = this.#queue.then(() => appendFile(file, line, 'utf8')).catch(this.onWriteError);
    return this.#queue;
  }

  /** Resolves once every queued write has finished. */
  flush(): Promise<void> {
    return this.#queue;
  }
}
