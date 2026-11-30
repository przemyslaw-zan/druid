import { IDLE_STATUS, message, type RunEvent } from '@druid/shared';
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderWithProviders } from '../test/render';
import { ActivityCard } from './ActivityCard';

const ts = '2026-11-26T10:00:00.000Z';
const base = { ts, runId: '20261126-100000-abcd' };
const title = message('runs.addAccount');

const EVENTS: RunEvent[] = [
  { ...base, seq: 0, type: 'run_started', title },
  { ...base, seq: 1, type: 'step_started', step: message('steps.waitForLogin') },
  {
    ...base,
    seq: 2,
    type: 'step_finished',
    step: message('steps.waitForLogin'),
    status: 'ok',
    durationMs: 1530,
  },
  {
    ...base,
    seq: 3,
    type: 'log',
    level: 'warn',
    message: message('logs.logInInWindow', { minutes: 15 }),
  },
  { ...base, seq: 4, type: 'screenshot', url: '/api/runs/x/screenshots/final.png' },
  { ...base, seq: 5, type: 'run_finished', outcome: 'completed' },
];

describe('ActivityCard', () => {
  it('shows every event as a line in Polish', () => {
    renderWithProviders(
      <ActivityCard live={{ status: IDLE_STATUS, events: EVENTS, connected: true }} />,
    );

    const log = screen.getByRole('log', { name: 'Dziennik aktywności' });
    expect(
      within(log)
        .getAllByRole('listitem')
        .map((item) => item.textContent?.replace(/^\d{2}:\d{2}:\d{2}/, '')),
    ).toEqual([
      'Rozpoczęto: Dodawanie konta',
      'Czekanie na zalogowanie (1,5 s)',
      'Zaloguj się na plemiona.pl w otwartym oknie przeglądarki. Druid poczeka do 15 min.',
      'Zakończono.',
    ]);
  });

  it('shows the latest screenshot', () => {
    renderWithProviders(
      <ActivityCard live={{ status: IDLE_STATUS, events: EVENTS, connected: true }} />,
    );

    expect(screen.getByRole('img', { name: 'Zrzut ekranu przeglądarki' })).toHaveAttribute(
      'src',
      '/api/runs/x/screenshots/final.png',
    );
  });

  it('says what to expect before anything has happened', () => {
    renderWithProviders(
      <ActivityCard live={{ status: IDLE_STATUS, events: [], connected: true }} />,
    );

    expect(screen.getByText(/Na razie nic się nie dzieje/)).toBeInTheDocument();
  });
});
