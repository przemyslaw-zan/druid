import { createTranslator, message } from '@druid/shared';
import { describe, expect, it } from 'vitest';
import { describeEvent, logEvents } from './describe-event';

const i18n = createTranslator('pl');
const base = { seq: 0, ts: '2026-11-26T10:00:00.000Z', runId: 'r1' };
const logIn = message('steps.waitForLogin');

describe('describeEvent', () => {
  it('names the task when a run starts', () => {
    const title = message('runs.addAccount');

    expect(describeEvent({ ...base, type: 'run_started', title }, i18n)).toEqual({
      text: 'Rozpoczęto: Dodawanie konta',
      tone: 'neutral',
    });
  });

  it('describes finished steps with their duration', () => {
    const event = {
      ...base,
      type: 'step_finished',
      step: logIn,
      status: 'ok',
      durationMs: 1530,
    } as const;

    expect(describeEvent(event, i18n)).toEqual({
      text: 'Czekanie na zalogowanie (1,5 s)',
      tone: 'good',
    });
  });

  it('marks a failed step, leaving the reason to the end of the run', () => {
    const event = {
      ...base,
      type: 'step_finished',
      step: logIn,
      status: 'failed',
      durationMs: 40,
      error: message('errors.loginTimedOut', { minutes: 15 }),
    } as const;

    expect(describeEvent(event, i18n)).toEqual({
      text: 'Czekanie na zalogowanie: błąd (40 ms)',
      tone: 'critical',
    });
  });

  it('does not call a step that was stopped a failure', () => {
    const event = {
      ...base,
      type: 'step_finished',
      step: logIn,
      status: 'stopped',
      durationMs: 40,
    } as const;

    expect(describeEvent(event, i18n)).toEqual({
      text: 'Czekanie na zalogowanie: przerwano',
      tone: 'neutral',
    });
  });

  it.each([
    ['info', 'neutral'],
    ['warn', 'warning'],
    ['error', 'critical'],
  ] as const)('marks %s log lines as %s', (level, tone) => {
    const event = { ...base, type: 'log', level, message: message('logs.noWorlds') } as const;

    expect(describeEvent(event, i18n)).toEqual({
      text: 'Na koncie nie ma aktywnych światów.',
      tone,
    });
  });

  it.each([
    ['completed', 'Zakończono.', 'good'],
    ['stopped', 'Zatrzymano.', 'neutral'],
  ] as const)('reports a %s run', (outcome, text, tone) => {
    expect(describeEvent({ ...base, type: 'run_finished', outcome }, i18n)).toEqual({
      text,
      tone,
    });
  });

  it('reports why a run failed on a second line', () => {
    const error = message('errors.loginWindowClosed');

    expect(
      describeEvent({ ...base, type: 'run_finished', outcome: 'failed', error }, i18n),
    ).toEqual({
      text: 'Nie powiodło się.',
      detail:
        'Okno przeglądarki zostało zamknięte przed zalogowaniem, więc konto nie zostało dodane.',
      tone: 'critical',
    });
  });
});

describe('logEvents', () => {
  const at = (seq: number) => ({ ...base, seq });
  const started = (seq: number, key: 'steps.waitForLogin' | 'steps.readAccount') =>
    ({ ...at(seq), type: 'step_started', step: message(key) }) as const;
  const finished = (seq: number, key: 'steps.waitForLogin' | 'steps.readAccount') =>
    ({
      ...at(seq),
      type: 'step_finished',
      step: message(key),
      status: 'ok',
      durationMs: 5,
    }) as const;

  it('replaces the line of a step that started with the line saying it finished', () => {
    const events = [
      started(0, 'steps.waitForLogin'),
      finished(1, 'steps.waitForLogin'),
      started(2, 'steps.readAccount'),
    ];

    expect(logEvents(events).map((event) => event.seq)).toEqual([1, 2]);
  });

  it('pairs each finish with the latest matching start of the same run', () => {
    const events = [
      started(0, 'steps.waitForLogin'),
      { ...started(1, 'steps.waitForLogin'), runId: 'r2' },
      finished(2, 'steps.waitForLogin'),
    ];

    expect(logEvents(events).map((event) => event.seq)).toEqual([1, 2]);
  });

  it('leaves out screenshots, which are shown on their own', () => {
    const events = [
      { ...at(0), type: 'screenshot', url: '/x.png' } as const,
      started(1, 'steps.waitForLogin'),
    ];

    expect(logEvents(events).map((event) => event.seq)).toEqual([1]);
  });
});
