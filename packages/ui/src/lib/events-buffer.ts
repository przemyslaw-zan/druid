import type { RunEvent } from '@druid/shared';

/**
 * Adds an event from the live stream, ignoring repeats (the server replays recent
 * events on connect) and keeping only the newest `limit`.
 */
export function appendEvent(events: RunEvent[], event: RunEvent, limit = 500): RunEvent[] {
  const last = events.at(-1);
  if (last && event.seq <= last.seq) return events;
  const next = [...events, event];
  return next.length > limit ? next.slice(next.length - limit) : next;
}
