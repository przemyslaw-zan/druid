import { describe, expect, it } from 'vitest';
import { IDLE_STATUS, RunEventSchema, RunStatusSchema } from './events';

const ts = '2026-11-26T10:00:00.000Z';
const base = { ts, runId: 'r1' };

describe('RunEventSchema', () => {
  it.each([
    {
      ...base,
      seq: 0,
      type: 'run_started',
      title: { key: 'runs.addAccount', params: { username: 'jan' } },
    },
    { ...base, seq: 1, type: 'step_started', step: { key: 'steps.logIn' } },
    {
      ...base,
      seq: 2,
      type: 'step_finished',
      step: { key: 'steps.logIn' },
      status: 'stopped',
      durationMs: 12,
    },
    { ...base, seq: 3, type: 'log', level: 'warn', message: { key: 'logs.browserFallback' } },
    { ...base, seq: 4, type: 'screenshot', url: '/x.png' },
    {
      ...base,
      seq: 5,
      type: 'run_finished',
      outcome: 'failed',
      error: { key: 'errors.unexpected', params: { detail: 'Boom' } },
    },
  ])('accepts a $type event', (event) => {
    expect(RunEventSchema.parse(event)).toEqual(event);
  });

  it('rejects unknown event types', () => {
    expect(RunEventSchema.safeParse({ ...base, seq: 0, type: 'mystery' }).success).toBe(false);
  });

  it('rejects plain-text messages, which could not be translated', () => {
    const event = { ...base, seq: 0, type: 'log', level: 'info', message: 'Hello' };

    expect(RunEventSchema.safeParse(event).success).toBe(false);
  });

  it('rejects timestamps that are not ISO 8601', () => {
    const event = { ...base, seq: 0, ts: 'yesterday', type: 'screenshot', url: '/x.png' };

    expect(RunEventSchema.safeParse(event).success).toBe(false);
  });
});

describe('RunStatusSchema', () => {
  it('accepts the idle status', () => {
    expect(RunStatusSchema.parse(IDLE_STATUS)).toEqual(IDLE_STATUS);
  });
});
