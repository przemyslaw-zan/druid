import { useQueries, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { useI18n } from '../i18n';
import { tabTitle, waitingForPlayer } from '../lib/status';
import type { LiveRun } from './useLiveRun';

/** How often the farming loops are asked when their next cycles are. */
const FARMING_REFRESH_MS = 15_000;

/**
 * Shows in the browser tab's title what Druid is doing, or how long until its next farming
 * cycle, counting down every second; so it can be seen from another tab, e.g. the game.
 * While the game's bot check waits for the player, it blinks.
 */
export function useTabTitle(live: LiveRun): void {
  const i18n = useI18n();
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: api.getAccounts });
  const worlds = [
    ...new Set((accounts.data ?? []).flatMap((account) => account.worlds.map(({ id }) => id))),
  ];
  const farming = useQueries({
    queries: worlds.map((world) => ({
      queryKey: ['game', world, 'farming'],
      queryFn: () => api.getFarming(world),
      refetchInterval: FARMING_REFRESH_MS,
    })),
  });
  const waiting = farming
    .flatMap((query) => query.data?.accounts ?? [])
    .flatMap(({ status }) =>
      status.state === 'waiting' && status.nextAt ? [Date.parse(status.nextAt)] : [],
    );
  const nextAt = waiting.length > 0 ? Math.min(...waiting) : null;
  const now = useSeconds(
    (live.status?.state === 'idle' && nextAt !== null) || waitingForPlayer(live.status),
  );
  const title = tabTitle(live.status, live.connected, nextAt, now, i18n);

  useEffect(() => {
    document.title = title;
  }, [title]);
}

/**
 * The time now, every second while `on`. A background tab's own timers are slowed to once
 * a minute after a few minutes, but a worker's are not, so a worker keeps the time when it
 * can; a plain timer otherwise.
 */
function useSeconds(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const tick = () => setNow(Date.now());
    tick();
    const worker = secondsWorker(tick);
    if (worker) return () => worker.stop();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [on]);
  return now;
}

function secondsWorker(tick: () => void): { stop: () => void } | undefined {
  if (typeof Worker === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return undefined;
  }
  try {
    const url = URL.createObjectURL(
      new Blob(['setInterval(() => postMessage(0), 1000);'], { type: 'text/javascript' }),
    );
    const worker = new Worker(url);
    worker.onmessage = tick;
    return {
      stop: () => {
        worker.terminate();
        URL.revokeObjectURL(url);
      },
    };
  } catch {
    return undefined;
  }
}
