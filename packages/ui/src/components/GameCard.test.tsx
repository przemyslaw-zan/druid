import { IDLE_STATUS, message, type GameWorld, type RunStatus } from '@druid/shared';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { mockApi, renderWithProviders } from '../test/render';
import { GameCard } from './GameCard';

const ACCOUNTS = {
  'GET /api/accounts': {
    body: {
      accounts: [
        {
          username: 'Gracz_1',
          addedAt: '2026-11-26T10:00:00.000Z',
          worlds: [{ id: 'pl236', name: 'Świat 236' }],
          profile: '0b7c5a1e-2f4d-4c1a-9e3b-6d8f0a2b4c6e',
        },
      ],
    },
  },
};
const WARSCHAU = { id: 377, name: 'Warschau', x: 484, y: 542 };
const barbarian = (id: number, x: number, y: number) => ({
  id,
  name: 'Wioska barbarzyńska',
  x,
  y,
});
const CONFIG = {
  speed: 1,
  unitSpeed: 1,
  church: true,
  relics: false,
  attackRatio: null,
  fakeLimit: 0,
  units: [
    { id: 'spear', speed: 18, carry: 25, attack: 10, pop: 1 },
    { id: 'sword', speed: 22, carry: 15, attack: 25, pop: 1 },
    { id: 'axe', speed: 18, carry: 10, attack: 40, pop: 1 },
    { id: 'spy', speed: 9, carry: 0, attack: 0, pop: 2 },
    { id: 'light', speed: 10, carry: 80, attack: 130, pop: 4 },
    { id: 'heavy', speed: 11, carry: 50, attack: 150, pop: 6 },
    { id: 'ram', speed: 30, carry: 0, attack: 2, pop: 5 },
    { id: 'knight', speed: 10, carry: 100, attack: 150, pop: 10 },
    { id: 'snob', speed: 35, carry: 0, attack: 30, pop: 100 },
    { id: 'militia', speed: 0.02, carry: 0, attack: 0, pop: 0 },
  ],
};

const NOT_READ: GameWorld = {
  world: 'pl236',
  config: null,
  accounts: [{ username: 'Gracz_1', readAt: null, villages: [], commands: [], limits: {} }],
};

const READ: GameWorld = {
  world: 'pl236',
  config: CONFIG,
  accounts: [
    {
      username: 'Gracz_1',
      readAt: '2026-11-27T14:00:00.000Z',
      villages: [
        {
          village: WARSCHAU,
          home: { spear: 28, sword: 25, spy: 4, light: 13, knight: 1 },
          faith: true,
          population: null,
          points: null,
          readAt: '2026-11-27T14:00:00.000Z',
        },
      ],
      commands: [
        {
          id: 2,
          type: 'return',
          villageId: 377,
          target: barbarian(1294, 484, 544),
          targetPlayerId: 0,
          departedAt: '2026-11-27T13:40:27.000Z',
          arrivesAt: '2026-11-27T13:50:27.000Z',
          returnsAt: null,
          units: { light: 5 },
        },
        {
          id: 1,
          type: 'attack',
          villageId: 377,
          target: barbarian(4762, 480, 541),
          targetPlayerId: 0,
          departedAt: '2026-11-27T13:56:25.000Z',
          // Far ahead, so it is still on its way whenever the test runs.
          arrivesAt: '2099-11-27T15:27:07.472Z',
          returnsAt: '2099-11-27T16:57:49.000Z',
          units: { spear: 10, sword: 5, spy: 1 },
        },
      ],
      limits: { 377: { light: 10 } },
    },
  ],
};

function show(game: GameWorld, routes = {}, status: RunStatus = IDLE_STATUS) {
  const calls = mockApi({ ...ACCOUNTS, 'GET /api/game/pl236': { body: game }, ...routes });
  return { calls, ...renderWithProviders(<GameCard status={status} />) };
}

const refreshButton = () => screen.getByRole('button', { name: 'Odśwież: Gracz_1, Świat 236' });

describe('GameCard', () => {
  it('offers to read the game of an account that hasn’t been read yet', async () => {
    show(NOT_READ);

    expect(await screen.findByRole('heading', { name: 'Gracz_1 · Świat 236' })).toBeInTheDocument();
    expect(screen.getByText(/^Gra nie była jeszcze odczytana\./)).toBeInTheDocument();
    expect(refreshButton()).toBeEnabled();
    expect(screen.queryByText('Ruchy wojsk')).not.toBeInTheDocument();
  });

  it('shows every unit farming may use, owned or not, at home and on their way', async () => {
    show(READ);

    const units = await screen.findByRole('table', {
      name: 'Jednostki w wiosce Warschau (484|542)',
    });
    // Not the taran, szlachcic or chłop: farming doesn't use them.
    expect(
      within(units)
        .getAllByRole('rowheader')
        .map((cell) => cell.textContent),
    ).toEqual([
      'Pikinier',
      'Miecznik',
      'Topornik',
      'Zwiadowca',
      'Lekki kawalerzysta',
      'Ciężki kawalerzysta',
      'Rycerz',
    ]);
    // The return and the attack add up: 10 pikinierów, 5 mieczników, a scout, 5 lekkich.
    const counts = (unit: string) =>
      within(within(units).getByRole('rowheader', { name: unit }).closest('tr')!)
        .getAllByRole('cell')
        .slice(0, 2)
        .map((cell) => cell.textContent);
    expect(counts('Pikinier')).toEqual(['28', '10']);
    expect(counts('Lekki kawalerzysta')).toEqual(['13', '5']);
    expect(counts('Topornik')).toEqual(['0', '0']);
    expect(screen.getByText(/^Odczytano 27 lis 2026, \d{2}:00$/)).toBeInTheDocument();
  });

  it('shows each unit’s limit on its slider: all of them, a share, or a number', async () => {
    show(READ);

    // No limit: all of them, 100%.
    const spears = await screen.findByRole('slider', { name: 'Na farmienie: Pikinier' });
    expect(spears).toHaveValue('100');
    expect(spears).toHaveAttribute('aria-valuetext', '100%, 38 z 38');
    expect(screen.getByRole('textbox', { name: 'Na farmienie: Pikinier, procent' })).toHaveValue(
      '100',
    );
    // 10 lekkich of the 18.
    const light = screen.getByRole('slider', { name: 'Na farmienie: Lekki kawalerzysta' });
    expect(light).toHaveValue('10');
    expect(light).toHaveAttribute('max', '18');
    expect(light).toHaveAttribute('aria-valuetext', '10 z 18');
    const lightMode = screen.getByRole('group', {
      name: 'Na farmienie: Lekki kawalerzysta, jak liczyć',
    });
    expect(within(lightMode).getByRole('button', { name: 'w sztukach' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    // One of a kind: the rycerz farms or doesn't.
    expect(screen.getByRole('checkbox', { name: 'Na farmienie: Rycerz' })).toBeChecked();
  });

  it('saves a slider once let go, building a second change on the first', async () => {
    const { calls } = show(READ, {
      'PUT /api/game/pl236/villages/377/limits': (body: unknown) => ({ body }),
    });
    const spears = await screen.findByRole('slider', { name: 'Na farmienie: Pikinier' });

    // Dragging only moves it; letting go saves.
    fireEvent.input(spears, { target: { value: '40' } });
    expect(calls.some((call) => call.method === 'PUT')).toBe(false);
    fireEvent.change(spears, { target: { value: '50' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Na farmienie: Rycerz' }));

    await waitFor(() => expect(calls.filter((call) => call.method === 'PUT')).toHaveLength(2));
    expect(calls.filter((call) => call.method === 'PUT').map((call) => call.body)).toEqual([
      { limits: { light: 10, spear: { percent: 50 } } },
      { limits: { light: 10, spear: { percent: 50 }, knight: 0 } },
    ]);
  });

  it('switches a limit between a share and a number, keeping about as many', async () => {
    const { calls } = show(READ, {
      'PUT /api/game/pl236/villages/377/limits': (body: unknown) => ({ body }),
    });
    const lightMode = await screen.findByRole('group', {
      name: 'Na farmienie: Lekki kawalerzysta, jak liczyć',
    });

    // 10 of 18 is 56%.
    await userEvent.click(within(lightMode).getByRole('button', { name: 'w procentach' }));
    await waitFor(() => expect(calls.filter((call) => call.method === 'PUT')).toHaveLength(1));
    expect(calls.find((call) => call.method === 'PUT')?.body).toEqual({
      limits: { light: { percent: 56 } },
    });
  });

  it('takes a number typed next to the slider, and puts back anything else', async () => {
    const { calls } = show(READ, {
      'PUT /api/game/pl236/villages/377/limits': (body: unknown) => ({ body }),
    });
    const spears = await screen.findByRole('textbox', { name: 'Na farmienie: Pikinier, procent' });

    await userEvent.clear(spears);
    await userEvent.type(spears, 'dużo');
    await userEvent.tab();
    expect(spears).toHaveValue('100');
    expect(calls.some((call) => call.method === 'PUT')).toBe(false);

    await userEvent.clear(spears);
    await userEvent.type(spears, '30{Enter}');
    await waitFor(() => expect(calls.filter((call) => call.method === 'PUT')).toHaveLength(1));
    expect(calls.find((call) => call.method === 'PUT')?.body).toEqual({
      limits: { light: 10, spear: { percent: 30 } },
    });
  });

  it('lists the troop movements with what they carry and when they get there', async () => {
    show(READ);

    const commands = await screen.findByRole('table', { name: 'Ruchy wojsk, od najbliższego' });
    const [, back, attack] = within(commands).getAllByRole('row');
    expect(back).toHaveTextContent('Powrót z Wioska barbarzyńska (484|544)');
    expect(back).toHaveTextContent('Lekki kawalerzysta 5');
    expect(back).toHaveTextContent('400');
    expect(back).toHaveTextContent('już minęło');
    expect(attack).toHaveTextContent('Atak na Wioska barbarzyńska (480|541)');
    expect(attack).toHaveTextContent('Pikinier 10, Miecznik 5, Zwiadowca 1');
    // 10 × 25 + 5 × 15: a scout carries nothing.
    expect(attack).toHaveTextContent('325');
    expect(attack).toHaveTextContent(/za \d+:\d{2}:\d{2}/);
  });

  it('reads the game when asked, and says when that failed', async () => {
    const { calls, rerender } = show(NOT_READ, {
      'POST /api/game/pl236/read': { status: 202, body: { runId: 'r1' } },
    });
    await screen.findByRole('heading', { name: 'Gracz_1 · Świat 236' });

    await userEvent.click(refreshButton());
    await screen.findByText('Odczytywanie gry w przeglądarce…');
    rerender(
      <GameCard
        status={{
          ...IDLE_STATUS,
          lastRun: {
            runId: 'r1',
            title: message('runs.readGame', { world: 'Świat 236' }),
            outcome: 'failed',
            endedAt: '2026-11-27T14:00:05.000Z',
            error: message('errors.loggedOut', { username: 'Gracz_1' }),
          },
        }}
      />,
    );

    expect(calls).toContainEqual({
      method: 'POST',
      path: '/api/game/pl236/read',
      body: { username: 'Gracz_1' },
    });
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Nie udało się odczytać gry.');
    expect(alert).toHaveTextContent(
      /^Nie udało się odczytać gry\.Konto Gracz_1 nie jest już zalogowane/,
    );
  });

  it('waits while Druid is busy with another task', async () => {
    show(NOT_READ, {}, { ...IDLE_STATUS, state: 'running', runId: 'r9' });

    await screen.findByRole('heading', { name: 'Gracz_1 · Świat 236' });
    expect(refreshButton()).toBeDisabled();
    expect(screen.getByText('Poczekaj, aż Druid skończy bieżące zadanie.')).toBeInTheDocument();
  });

  it('waits for an account before there is anything to read', async () => {
    mockApi({ 'GET /api/accounts': { body: { accounts: [] } } });
    renderWithProviders(<GameCard status={IDLE_STATUS} />);

    expect(await screen.findByText('Wojska pojawią się po dodaniu konta.')).toBeInTheDocument();
  });
});
