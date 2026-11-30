import { createTranslator, IDLE_STATUS, message, type RunStatus } from '@druid/shared';
import { describe, expect, it } from 'vitest';
import { describeStatus, tabTitle } from './status';

const i18n = createTranslator('pl');
const title = message('runs.addAccount');

const lastRun = (outcome: 'completed' | 'failed' | 'stopped'): RunStatus => ({
  ...IDLE_STATUS,
  lastRun: { runId: 'r1', title, outcome, endedAt: '2026-11-26T10:00:00.000Z' },
});

const running = (currentStep: RunStatus['currentStep']): RunStatus => ({
  ...IDLE_STATUS,
  state: 'running',
  runId: 'r1',
  title,
  startedAt: '2026-11-26T10:00:00.000Z',
  currentStep,
});

describe('describeStatus', () => {
  it('calls the player to the game’s bot check, which Druid waits for them to solve', () => {
    expect(describeStatus(running(message('steps.waitForBotCheck')), i18n)).toEqual({
      label: 'Czeka na Ciebie',
      detail: 'Czekanie na rozwiązanie ochrony botowej',
      tone: 'warning',
    });
  });

  it('waits for the first status from the server', () => {
    expect(describeStatus(null, i18n)).toMatchObject({ label: 'Łączenie…', tone: 'neutral' });
  });

  it('shows the current step while running', () => {
    expect(describeStatus(running(message('steps.waitForLogin')), i18n)).toEqual({
      label: 'Pracuje',
      detail: 'Czekanie na zalogowanie',
      tone: 'running',
    });
  });

  it('shows the task before its first step', () => {
    expect(describeStatus(running(null), i18n).detail).toBe('Dodawanie konta');
  });

  it.each([
    ['completed', 'ostatnie zadanie zakończone', 'good'],
    ['failed', 'ostatnie zadanie nie powiodło się', 'critical'],
    ['stopped', 'ostatnie zadanie przerwane', 'neutral'],
  ] as const)('summarises a %s last run when idle', (outcome, detail, tone) => {
    expect(describeStatus(lastRun(outcome), i18n)).toEqual({ label: 'Bezczynny', detail, tone });
  });

  it('just says idle when nothing has run yet', () => {
    expect(describeStatus(IDLE_STATUS, i18n)).toEqual({
      label: 'Bezczynny',
      detail: null,
      tone: 'neutral',
    });
  });
});

describe('tabTitle', () => {
  const NOW = Date.parse('2026-11-30T14:00:00.000Z');
  const idle = { ...IDLE_STATUS };

  it('counts down to the next farming cycle while Druid waits', () => {
    expect(tabTitle(idle, true, NOW + 754_000, NOW, i18n)).toBe('Cykl za 0:12:34 · Druid');
    expect(tabTitle(idle, true, NOW - 1000, NOW, i18n)).toBe('Cykl zaraz · Druid');
    expect(tabTitle(idle, true, null, NOW, i18n)).toBe('Bezczynny · Druid');
  });

  it('says what Druid is doing while it works', () => {
    expect(tabTitle(running(message('steps.waitForLogin')), true, NOW + 754_000, NOW, i18n)).toBe(
      'Czekanie na zalogowanie · Druid',
    );
    expect(tabTitle(running(null), true, null, NOW, i18n)).toBe(
      i18n.t('tab.running', { doing: i18n.message(title) }),
    );
  });

  it('blinks while the game’s bot check waits for the player', () => {
    const waiting = running(message('steps.waitForBotCheck'));

    expect(tabTitle(waiting, true, null, NOW, i18n)).toBe('⚠ Ochrona botowa! · Druid');
    expect(tabTitle(waiting, true, null, NOW + 1000, i18n)).toBe('Rozwiąż ją w oknie gry · Druid');
  });

  it('says when it is connecting, or has lost the connection', () => {
    expect(tabTitle(null, false, null, NOW, i18n)).toBe('Łączenie · Druid');
    expect(tabTitle(idle, false, NOW + 1000, NOW, i18n)).toBe('Brak połączenia · Druid');
  });
});
