import { IDLE_STATUS, message, type RunStatus } from '@druid/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { mockApi, renderWithProviders } from '../test/render';
import { AccountsCard } from './AccountsCard';

const NO_ACCOUNTS = { 'GET /api/accounts': { body: { accounts: [] } } };
const STARTS_R1 = { 'POST /api/accounts': { status: 202, body: { runId: 'r1' } } };
const title = message('runs.addAccount');
const PROFILE = '0b7c5a1e-2f4d-4c1a-9e3b-6d8f0a2b4c6e';

function finished(outcome: 'completed' | 'failed' | 'stopped', runId = 'r1'): RunStatus {
  return {
    ...IDLE_STATUS,
    lastRun: {
      runId,
      title,
      outcome,
      endedAt: '2026-11-26T10:00:05.000Z',
      ...(outcome === 'failed' && { error: message('errors.loginWindowClosed') }),
    },
  };
}

const waitingForLogin: RunStatus = {
  ...IDLE_STATUS,
  state: 'running',
  runId: 'r1',
  title,
  startedAt: '2026-11-26T10:00:00.000Z',
  currentStep: message('steps.waitForLogin'),
};

const addButton = () => screen.getByRole('button', { name: 'Dodaj konto' });

describe('AccountsCard', () => {
  it('lists saved accounts with their worlds', async () => {
    mockApi({
      'GET /api/accounts': {
        body: {
          accounts: [
            {
              username: 'Gracz_1',
              addedAt: '2026-11-26T10:00:00.000Z',
              worlds: [
                { id: 'pl236', name: 'Świat 236' },
                { id: 'pl230', name: 'Świat 230' },
              ],
              profile: PROFILE,
            },
            {
              username: 'nowy',
              addedAt: '2026-11-26T11:00:00.000Z',
              worlds: [],
              profile: PROFILE,
            },
          ],
        },
      },
    });
    renderWithProviders(<AccountsCard status={IDLE_STATUS} />);

    expect(await screen.findByText('Gracz_1')).toBeInTheDocument();
    const worlds = screen.getByRole('list', { name: 'Światy' });
    expect(
      within(worlds)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Świat 236', 'Świat 230']);
    expect(screen.getAllByText(/^Dodano 26 lis 2026/)).toHaveLength(2);
    expect(screen.getByText('Brak aktywnych światów')).toBeInTheDocument();
  });

  it('says when no account has been added yet, and how adding works', async () => {
    mockApi(NO_ACCOUNTS);
    renderWithProviders(<AccountsCard status={IDLE_STATUS} />);

    expect(await screen.findByText('Nie dodano jeszcze żadnego konta.')).toBeInTheDocument();
    expect(screen.getByText(/Druid nie odczytuje ani nie zapisuje hasła/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Hasło/)).not.toBeInTheDocument();
  });

  it('opens the login window, waits, then reports the saved account', async () => {
    const calls = mockApi({ ...NO_ACCOUNTS, ...STARTS_R1 });
    const { rerender } = renderWithProviders(<AccountsCard status={IDLE_STATUS} />);

    await userEvent.click(addButton());

    expect(calls.at(-1)).toEqual({ method: 'POST', path: '/api/accounts', body: undefined });
    expect(
      await screen.findByText('Zaloguj się w otwartym oknie przeglądarki…'),
    ).toBeInTheDocument();
    expect(addButton()).toBeDisabled();

    rerender(<AccountsCard status={waitingForLogin} />);
    rerender(<AccountsCard status={finished('completed')} />);

    expect(screen.getByText('Konto zostało zapisane.')).toBeInTheDocument();
    expect(addButton()).toBeEnabled();
  });

  it('explains why the account was not added', async () => {
    mockApi({ ...NO_ACCOUNTS, ...STARTS_R1 });
    const { rerender } = renderWithProviders(<AccountsCard status={IDLE_STATUS} />);

    await userEvent.click(addButton());
    await screen.findByText('Zaloguj się w otwartym oknie przeglądarki…');
    rerender(<AccountsCard status={finished('failed')} />);

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Nie udało się dodać konta.');
    expect(alert).toHaveTextContent(
      'Okno przeglądarki zostało zamknięte przed zalogowaniem, więc konto nie zostało dodane.',
    );
  });

  it('says when adding was stopped', async () => {
    mockApi({ ...NO_ACCOUNTS, ...STARTS_R1 });
    const { rerender } = renderWithProviders(<AccountsCard status={IDLE_STATUS} />);

    await userEvent.click(addButton());
    await screen.findByText('Zaloguj się w otwartym oknie przeglądarki…');
    rerender(<AccountsCard status={finished('stopped')} />);

    expect(screen.getByText('Dodawanie konta zostało przerwane.')).toBeInTheDocument();
  });

  it('ignores the outcome of other runs', async () => {
    mockApi({ ...NO_ACCOUNTS, 'POST /api/accounts': { status: 202, body: { runId: 'r2' } } });
    const { rerender } = renderWithProviders(<AccountsCard status={finished('failed', 'r1')} />);

    await userEvent.click(addButton());
    rerender(<AccountsCard status={finished('failed', 'r1')} />);

    expect(
      await screen.findByText('Zaloguj się w otwartym oknie przeglądarki…'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('waits while Druid is busy with another task', () => {
    mockApi(NO_ACCOUNTS);
    renderWithProviders(<AccountsCard status={waitingForLogin} />);

    expect(addButton()).toBeDisabled();
    expect(screen.getByText('Poczekaj, aż Druid skończy bieżące zadanie.')).toBeInTheDocument();
  });

  it('passes on the server’s refusal when another task got there first', async () => {
    mockApi({
      ...NO_ACCOUNTS,
      'POST /api/accounts': { status: 409, body: { error: { key: 'api.runInProgress' } } },
    });
    renderWithProviders(<AccountsCard status={IDLE_STATUS} />);

    await userEvent.click(addButton());

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Druid wykonuje już inne zadanie. Poczekaj, aż się skończy.',
      ),
    );
  });
});
