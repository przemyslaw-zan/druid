import { IDLE_STATUS, message, type RunEvent, type RunStatus } from '@druid/shared';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { fakeNotifications } from './test/notifications';
import { mockApi, renderWithProviders, type ApiCall } from './test/render';

/** Stands in for the browser's EventSource, which jsdom lacks. */
class FakeEventSource {
  static latest: FakeEventSource | undefined;
  readonly listeners = new Map<string, ((message: MessageEvent) => void)[]>();

  constructor(readonly url: string) {
    FakeEventSource.latest = this;
  }

  addEventListener(type: string, listener: (message: MessageEvent) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  close() {}

  emit(type: string, data?: unknown) {
    const event = new MessageEvent(type, { data: JSON.stringify(data) });
    act(() => this.listeners.get(type)?.forEach((listener) => listener(event)));
  }
}

const title = message('runs.addAccount');
const ACCOUNT = {
  username: 'Gracz_1',
  addedAt: '2026-11-26T10:00:00.000Z',
  worlds: [{ id: 'pl236', name: 'Świat 236' }],
  profile: '0b7c5a1e-2f4d-4c1a-9e3b-6d8f0a2b4c6e',
};
let calls: ApiCall[];

function withAccounts(accounts: unknown[], selection: unknown = null) {
  calls = mockApi({
    'GET /api/settings': { body: { language: 'pl' } },
    'GET /api/accounts': { body: { accounts } },
    'GET /api/selection': { body: { selection } },
    'PUT /api/selection': (body) => ({ body: { selection: body } }),
    'GET /api/map': { body: { worlds: [] } },
  });
}

beforeEach(() => {
  window.location.hash = '';
  vi.stubGlobal('EventSource', FakeEventSource);
  withAccounts([]);
});

describe('App', () => {
  it('has a tab per section, in Polish, and starts with adding an account', async () => {
    renderWithProviders(<App />);

    expect(screen.getByRole('heading', { name: 'Druid' })).toBeInTheDocument();
    expect(screen.getByText('Automatyzacja gry Plemiona')).toBeInTheDocument();
    const tabs = within(screen.getByRole('tablist', { name: 'Sekcje' })).getAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      'Farmienie',
      'Skuteczność',
      'Wojska',
      'Mapa',
      'Wioska',
      'Aktywność',
      'Konta',
      'Ustawienia',
    ]);
    // With no account yet, there is nothing to farm with, nor to choose above the tabs.
    expect(await screen.findByText('Nie dodano jeszcze żadnego konta.')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Konto i świat' })).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Konta' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel', { name: 'Konta' })).toContainElement(
      screen.getByRole('region', { name: 'Konta' }),
    );
    expect(document.documentElement.lang).toBe('pl');
  });

  it('opens on farming, shows one section at a time and keeps it in the address', async () => {
    withAccounts([ACCOUNT]);
    const user = userEvent.setup();
    renderWithProviders(<App />);

    expect(await screen.findByRole('region', { name: 'Farmienie' })).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Mapa' }));

    expect(screen.getByRole('region', { name: 'Mapa' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Farmienie' })).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Mapa' })).toHaveAttribute('aria-selected', 'true');
    expect(window.location.hash).toBe('#map');

    // The arrow keys, Home and End move along the tabs, round from the last to the first.
    await user.keyboard('{End}');
    expect(screen.getByRole('tab', { name: 'Ustawienia' })).toHaveFocus();
    expect(screen.getByRole('region', { name: 'Ustawienia' })).toBeInTheDocument();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Farmienie' })).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    expect(screen.getByRole('tab', { name: 'Ustawienia' })).toHaveFocus();
  });

  it('shows the account and world chosen last above the tabs, and remembers a new choice', async () => {
    const second = {
      ...ACCOUNT,
      username: 'Gracz_2',
      worlds: [...ACCOUNT.worlds, { id: 'pl240', name: 'Świat 240' }],
    };
    withAccounts([ACCOUNT, second], { username: 'Gracz_2', world: 'pl240' });
    const user = userEvent.setup();
    renderWithProviders(<App />);

    const bar = await screen.findByRole('region', { name: 'Konto i świat' });
    const account = within(bar).getByRole('combobox', { name: 'Konto' });
    expect(account).toHaveValue('Gracz_2');
    expect(within(bar).getByRole('combobox', { name: 'Świat' })).toHaveValue('pl240');
    // The tabs show it: the plan is of that world.
    await waitFor(() => expect(calls.map((call) => call.path)).toContain('/api/game/pl240/plan'));

    await user.selectOptions(account, 'Gracz_1');

    expect(calls).toContainEqual({
      method: 'PUT',
      path: '/api/selection',
      body: { username: 'Gracz_1', world: 'pl236' },
    });
    expect(account).toHaveValue('Gracz_1');
    expect(within(bar).getByRole('combobox', { name: 'Świat' })).toHaveValue('pl236');
    await waitFor(() => expect(calls.map((call) => call.path)).toContain('/api/game/pl236/plan'));
  });

  it('starts with the first account and world while none has been chosen', async () => {
    withAccounts([ACCOUNT]);
    renderWithProviders(<App />);

    const bar = await screen.findByRole('region', { name: 'Konto i świat' });
    expect(within(bar).getByRole('combobox', { name: 'Konto' })).toHaveValue('Gracz_1');
    expect(within(bar).getByRole('switch', { name: 'Farmienie' })).toBeInTheDocument();
  });

  it('opens the village the address names, and keeps it while other tabs are open', async () => {
    withAccounts([ACCOUNT]);
    window.location.hash = '#village/pl236/4168';
    const user = userEvent.setup();
    renderWithProviders(<App />);

    expect(screen.getByRole('tab', { name: 'Wioska' })).toHaveAttribute('aria-selected', 'true');
    // This world's map hasn't been downloaded here.
    expect(
      await screen.findByText('Mapa tego świata nie jest jeszcze pobrana.'),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Mapa' }));
    expect(window.location.hash).toBe('#map');
    await user.click(screen.getByRole('tab', { name: 'Wioska' }));
    expect(window.location.hash).toBe('#village/pl236/4168');
  });

  it('opens the tab the address names', async () => {
    window.location.hash = '#stats';

    renderWithProviders(<App />);

    expect(
      await screen.findByRole('region', { name: 'Skuteczność farmienia' }),
    ).toBeInTheDocument();
  });

  it('follows the live stream: connection, status and run events', async () => {
    window.location.hash = '#activity';
    renderWithProviders(<App />);
    const source = FakeEventSource.latest!;
    expect(source.url).toBe('/api/events');
    const banner = screen.getByRole('banner');
    const badge = within(banner).getByRole('status');
    expect(badge).toHaveTextContent('Brak połączenia');

    source.emit('open');
    const running: RunStatus = {
      ...IDLE_STATUS,
      state: 'running',
      runId: 'r1',
      title,
      startedAt: '2026-11-26T10:00:00.000Z',
      currentStep: message('steps.waitForLogin'),
    };
    source.emit('status', running);
    expect(badge).toHaveTextContent('PracujeCzekanie na zalogowanie');
    // Stop is in the header, whichever tab is open.
    expect(within(banner).getByRole('button', { name: 'Zatrzymaj' })).toBeInTheDocument();

    const finished: RunEvent = {
      seq: 7,
      ts: '2026-11-26T10:00:05.000Z',
      runId: 'r1',
      type: 'run_finished',
      outcome: 'completed',
    };
    await waitFor(() =>
      expect(calls.filter((call) => call.path === '/api/accounts')).toHaveLength(1),
    );
    source.emit('run', finished);

    expect(screen.getByText('Zakończono.')).toBeInTheDocument();
    // The run may have saved an account, so the list is fetched again.
    await waitFor(() =>
      expect(calls.filter((call) => call.path === '/api/accounts')).toHaveLength(2),
    );
  });

  it('shows in the tab’s title what Druid does, and how long until the next cycle', async () => {
    const nextAt = new Date(Date.now() + 10 * 60_000).toISOString();
    calls = mockApi({
      'GET /api/settings': { body: { language: 'pl' } },
      'GET /api/accounts': { body: { accounts: [ACCOUNT] } },
      'GET /api/map': { body: { worlds: [] } },
      'GET /api/game/pl236/farming': {
        body: {
          world: 'pl236',
          accounts: [
            {
              username: 'Gracz_1',
              status: {
                mode: 'live',
                paused: false,
                state: 'waiting',
                nextAt,
                nextReason: null,
                error: null,
                lastCycle: null,
              },
              recent: [],
            },
          ],
        },
      },
    });
    window.location.hash = '#accounts';
    renderWithProviders(<App />);
    const source = FakeEventSource.latest!;
    expect(document.title).toBe('Łączenie · Druid');

    source.emit('open');
    source.emit('status', {
      ...IDLE_STATUS,
      state: 'running',
      runId: 'r1',
      title,
      startedAt: '2026-11-26T10:00:00.000Z',
      currentStep: message('steps.waitForLogin'),
    });
    expect(document.title).toBe('Czekanie na zalogowanie · Druid');

    source.emit('status', IDLE_STATUS);
    await waitFor(() => expect(document.title).toMatch(/^Cykl za 0:(09|10):\d{2} · Druid$/));
  });

  it('shows a Windows notification, once, when the game’s bot check waits for the player', async () => {
    const notifications = fakeNotifications('granted');
    window.location.hash = '#accounts';
    renderWithProviders(<App />);
    const source = FakeEventSource.latest!;
    source.emit('open');
    const waiting: RunStatus = {
      ...IDLE_STATUS,
      state: 'running',
      runId: 'r1',
      title,
      startedAt: '2026-11-26T10:00:00.000Z',
      currentStep: message('steps.waitForBotCheck'),
    };

    source.emit('status', waiting);
    source.emit('status', { ...waiting });

    await waitFor(() => expect(notifications.shown).toHaveLength(1));
    expect(notifications.shown[0]).toMatchObject({
      title: 'Druid: ochrona botowa',
      options: { tag: 'druid-bot-check', requireInteraction: true },
    });
    // Another run that waits gets its own.
    source.emit('status', { ...waiting, runId: 'r2' });
    await waitFor(() => expect(notifications.shown).toHaveLength(2));
    vi.unstubAllGlobals();
    vi.stubGlobal('EventSource', FakeEventSource);
  });

  it('ignores stream messages it cannot read', () => {
    window.location.hash = '#activity';
    renderWithProviders(<App />);
    const source = FakeEventSource.latest!;
    source.emit('open');

    source.emit('run', { type: 'mystery' });
    source.emit('status', 'nonsense');

    expect(screen.getByText(/Na razie nic się nie dzieje/)).toBeInTheDocument();
  });
});
