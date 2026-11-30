import type { RunEvent } from '@druid/shared';
import { describe, expect, it } from 'vitest';
import { appendEvent } from './events-buffer';

const event = (seq: number): RunEvent => ({
  seq,
  ts: '2026-11-26T10:00:00.000Z',
  runId: 'r1',
  type: 'log',
  level: 'info',
  message: { key: 'logs.noWorlds' },
});

describe('appendEvent', () => {
  it('adds new events in order', () => {
    expect(appendEvent([event(0)], event(1))).toEqual([event(0), event(1)]);
  });

  it('ignores events it already has', () => {
    const events = [event(0), event(1)];

    expect(appendEvent(events, event(1))).toBe(events);
    expect(appendEvent(events, event(0))).toBe(events);
  });

  it('keeps only the newest events', () => {
    const events = [event(0), event(1), event(2)];

    expect(appendEvent(events, event(3), 3)).toEqual([event(1), event(2), event(3)]);
  });
});
