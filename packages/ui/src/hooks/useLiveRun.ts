import { RunEventSchema, RunStatusSchema, type RunEvent, type RunStatus } from '@druid/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { appendEvent } from '../lib/events-buffer';

export interface LiveRun {
  status: RunStatus | null;
  events: RunEvent[];
  connected: boolean;
}

function parseData(message: MessageEvent): unknown {
  const data: unknown = message.data;
  try {
    return typeof data === 'string' ? JSON.parse(data) : null;
  } catch {
    return null;
  }
}

/** Follows the server's live event stream (status and run events) over SSE. */
export function useLiveRun(): LiveRun {
  const queryClient = useQueryClient();
  const [live, setLive] = useState<LiveRun>({ status: null, events: [], connected: false });

  useEffect(() => {
    const source = new EventSource('/api/events');
    // The server replays its recent events on every (re)connect.
    source.addEventListener('open', () => setLive((s) => ({ ...s, connected: true, events: [] })));
    source.addEventListener('error', () => setLive((s) => ({ ...s, connected: false })));
    source.addEventListener('status', (message) => {
      const status = RunStatusSchema.safeParse(parseData(message));
      if (status.success) setLive((s) => ({ ...s, status: status.data }));
    });
    source.addEventListener('run', (message) => {
      const event = RunEventSchema.safeParse(parseData(message));
      if (!event.success) return;
      setLive((s) => ({ ...s, events: appendEvent(s.events, event.data) }));
      // A run may have saved an account, or read the game.
      if (event.data.type === 'run_finished') {
        void queryClient.invalidateQueries({ queryKey: ['accounts'] });
        void queryClient.invalidateQueries({ queryKey: ['game'] });
      }
    });
    return () => source.close();
  }, [queryClient]);

  return live;
}
