import type { RunStatus, StartRunResponse } from '@druid/shared';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';

export type FinishedRun = NonNullable<RunStatus['lastRun']>;

/** Starts a run with `start`, then follows it through the live `status` until it ends. */
export function useRun(start: () => Promise<StartRunResponse>, status: RunStatus | null) {
  const [runId, setRunId] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: start,
    onSuccess: (started) => setRunId(started.runId),
  });
  const lastRun = status?.lastRun;
  const finished: FinishedRun | null = runId !== null && lastRun?.runId === runId ? lastRun : null;
  const waiting = mutation.isPending || (runId !== null && finished === null);
  return {
    start: () => {
      setRunId(null);
      mutation.mutate();
    },
    /** Starting, or running. */
    waiting,
    /** Another run is in progress, so this one can't start. */
    busy: !waiting && status !== null && status.state !== 'idle',
    finished,
    /** Why the run couldn't start. */
    error: mutation.isError ? mutation.error : null,
  };
}
