import type { MapStatus, VillageDetails, WorldMap } from '@druid/shared';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { mockApi, renderWithProviders, wholeText } from '../test/render';
import { MapCard } from './MapCard';

const STATUS: MapStatus = {
  world: 'pl236',
  villages: 3,
  barbarianVillages: 1,
  players: 2,
  mapTime: '2026-11-27T02:17:22.000Z',
  lastChanges: 3,
  checkedAt: '2026-11-27T02:20:00.000Z',
  nextCheckAt: '2026-11-27T02:30:00.000Z',
};

const HOME = { id: 377, name: 'Warschau', x: 484, y: 542, playerId: 7, points: 328 };

const WORLD: WorldMap = {
  villages: [
    [377, 'Warschau', 484, 542, 7, 328],
    [4168, 'Wioska barbarzyńska', 483, 542, 0, 50],
    [900, 'Stare Miasto', 487, 546, 8, 416],
  ],
  players: [
    [7, 'Gracz_1', 9],
    [8, 'Sąsiad', 0],
  ],
  allies: [[9, 'DCh']],
};

const HISTORY: VillageDetails = {
  village: { id: 4168, name: 'Wioska barbarzyńska', x: 483, y: 542, playerId: 0, points: 50 },
  history: [
    { at: '2026-11-27T00:17:22.000Z', playerId: 0, points: 36 },
    { at: '2026-11-27T01:17:22.000Z', playerId: 0, points: 41 },
    { at: '2026-11-27T02:17:22.000Z', playerId: 0, points: 50 },
  ],
  players: [],
};

// Without layout (jsdom) the map is 640 × 461 px with 25.6 px squares, centred on the
// middle of (484|542), so a square's middle sits at these pixels.
const SQUARE = 25.6;
const pixelOf = (x: number, y: number) => ({
  clientX: 320 + (x - 484) * SQUARE,
  clientY: 230.5 + (y - 542) * SQUARE,
});

function showMap(extra: Parameters<typeof mockApi>[0] = {}) {
  const calls = mockApi({
    'GET /api/map': { body: { worlds: [STATUS] } },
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
    'GET /api/map/pl236/accounts': {
      body: {
        accounts: [
          {
            username: 'Gracz_1',
            player: { id: 7, name: 'Gracz_1', allyId: 9, villages: 1, points: 328 },
            villages: [HOME],
          },
        ],
      },
    },
    'GET /api/map/pl236/villages': { body: WORLD },
    'GET /api/map/pl236/villages/4168': { body: HISTORY },
    'GET /api/map/pl236/villages/900': {
      body: {
        village: { id: 900, name: 'Stare Miasto', x: 487, y: 546, playerId: 8, points: 416 },
        history: [{ at: '2026-11-27T02:17:22.000Z', playerId: 8, points: 416 }],
        players: [{ id: 8, name: 'Sąsiad', allyId: 0, villages: 1, points: 416 }],
      },
    },
    ...extra,
  });
  renderWithProviders(<MapCard />);
  return calls;
}

const theMap = (centre = '484|542') =>
  screen.findByRole('application', { name: `Mapa świata, środek: ${centre}` }, { timeout: 3000 });

describe('the map view', () => {
  it('starts on the user’s village, with the legend and how to move the map', async () => {
    showMap();

    const map = await theMap();
    expect(map).toHaveAccessibleDescription(/^Przeciągnij, aby przesunąć mapę/);
    const legend = screen.getByRole('list', { name: 'Legenda' });
    expect(
      within(legend)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Twoje wioski', 'Wioski graczy', 'Wioski barbarzyńskie']);
  });

  it('shows a village’s details when the pointer is over it', async () => {
    showMap();
    const map = await theMap();

    fireEvent.pointerMove(map, pixelOf(487, 546));

    expect(screen.getByText('416 pkt')).toBeInTheDocument();
    expect(screen.getByText('487|546 · K54')).toBeInTheDocument();
    expect(screen.getByText('Sąsiad')).toBeInTheDocument();
    expect(screen.getByText('5 pól od Warschau')).toBeInTheDocument();

    fireEvent.pointerMove(map, pixelOf(485, 545));
    expect(screen.queryByText('416 pkt')).not.toBeInTheDocument();
  });

  it('opens a clicked village with its points over time, also as a table', async () => {
    showMap();
    const map = await theMap();

    fireEvent.click(map, pixelOf(483, 542));

    const panel = await screen.findByRole('region', { name: 'Wioska barbarzyńska' });
    expect(within(panel).getByText('1 pole od Warschau')).toBeInTheDocument();
    expect(
      await within(panel).findByRole('img', { name: 'Punkty wioski Wioska barbarzyńska w czasie' }),
    ).toBeInTheDocument();

    await userEvent.click(within(panel).getByRole('button', { name: 'Pokaż jako tabelę' }));
    const rows = within(panel).getAllByRole('row');
    expect(rows.slice(1).map((row) => within(row).getAllByRole('cell')[1]?.textContent)).toEqual([
      '50 pkt',
      '41 pkt',
      '36 pkt',
    ]);

    await userEvent.click(within(panel).getByRole('button', { name: 'Zamknij' }));
    expect(screen.queryByRole('region', { name: 'Wioska barbarzyńska' })).not.toBeInTheDocument();
  });

  it('says when a village has no history to draw yet', async () => {
    showMap({
      'GET /api/map/pl236/villages/4168': {
        body: { ...HISTORY, history: HISTORY.history.slice(0, 1) },
      },
    });
    fireEvent.click(await theMap(), pixelOf(483, 542));

    expect(
      await screen.findByText(/^Wykres pojawi się, gdy punkty wioski się zmienią/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pokaż jako tabelę' })).not.toBeInTheDocument();
  });

  it('moves with the arrow keys', async () => {
    showMap();
    const map = await theMap();

    fireEvent.keyDown(map, { key: 'ArrowRight' });
    expect(await theMap('489|542')).toBeInTheDocument();

    fireEvent.keyDown(map, { key: 'ArrowUp' });
    expect(await theMap('489|537')).toBeInTheDocument();
  });

  it('glides to typed coordinates and back home', async () => {
    showMap();
    await theMap();

    await userEvent.type(screen.getByLabelText('Współrzędne'), '500|500');
    await userEvent.click(screen.getByRole('button', { name: 'Pokaż' }));
    expect(await theMap('500|500')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Moja wioska' }));
    expect(await theMap('484|542')).toBeInTheDocument();
  });

  it('stays over the continents with villages, plus one around them', async () => {
    // The villages are on K54, so the map may show x 300-599 and y 400-699.
    showMap();
    await theMap();

    await userEvent.type(screen.getByLabelText('Współrzędne'), '100|100');
    await userEvent.click(screen.getByRole('button', { name: 'Pokaż' }));

    // At the corner: half a frame (12.5 × 9 squares) in from x 300 and y 400.
    expect(await theMap('312|409')).toBeInTheDocument();
  });

  it('explains coordinates it cannot read', async () => {
    showMap();
    await theMap();

    await userEvent.type(screen.getByLabelText('Współrzędne'), 'gdzieś');
    await userEvent.click(screen.getByRole('button', { name: 'Pokaż' }));

    expect(screen.getByText('Wpisz współrzędne jako x|y, np. 484|542.')).toBeInTheDocument();
  });

  it('lists the villages in view nearest first, and keeps the map where it was', async () => {
    showMap();
    await theMap();

    await userEvent.click(screen.getByRole('button', { name: 'Pokaż jako listę' }));

    const table = screen.getByRole('table', { name: 'Wioski widoczne na mapie, od najbliższej' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((row) => within(row).getAllByRole('cell').at(-1)?.textContent)).toEqual([
      '0 pól',
      '1 pole',
      '5 pól',
    ]);
    expect(within(rows[0]!).getByText('Gracz_1 [DCh]')).toBeInTheDocument();

    await userEvent.click(within(rows[2]!).getByRole('button'));
    expect(await screen.findByRole('region', { name: 'Stare Miasto' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Pokaż mapę' }));
    await waitFor(() => expect(screen.queryByRole('table')).not.toBeInTheDocument());
    expect(await theMap()).toBeVisible();
  });
});

describe('troop movements on the map', () => {
  const MINUTE = 60_000;
  const started = Date.now();
  // Light cavalry halfway from Warschau (484|542) to (487|546), ten minutes from arriving.
  const ATTACK = {
    id: 55,
    type: 'attack',
    villageId: 377,
    target: { id: 900, name: 'Stare Miasto', x: 487, y: 546 },
    targetPlayerId: 8,
    departedAt: new Date(started - 10 * MINUTE).toISOString(),
    arrivesAt: new Date(started + 10 * MINUTE).toISOString(),
    returnsAt: new Date(started + 30 * MINUTE).toISOString(),
    units: { light: 2, spy: 1 },
  };
  const GAME = {
    world: 'pl236',
    config: {
      speed: 1,
      unitSpeed: 1,
      church: true,
      relics: false,
      attackRatio: null,
      fakeLimit: 0,
      units: [
        { id: 'spy', speed: 9, carry: 0, attack: 0, pop: 2 },
        { id: 'light', speed: 10, carry: 80, attack: 130, pop: 4 },
      ],
    },
    accounts: [
      {
        username: 'Gracz_1',
        readAt: new Date(started).toISOString(),
        villages: [
          {
            village: { id: 377, name: 'Warschau', x: 484, y: 542 },
            home: {},
            faith: true,
            readAt: new Date(started).toISOString(),
          },
        ],
        commands: [ATTACK],
        limits: {},
      },
    ],
  };
  const FARMING = {
    world: 'pl236',
    accounts: [
      {
        username: 'Gracz_1',
        status: {
          mode: 'live',
          paused: false,
          state: 'waiting',
          nextAt: null,
          nextReason: null,
          error: null,
          lastCycle: null,
        },
        recent: [
          {
            id: 1,
            runId: '20261128-100000-abcd',
            username: 'Gracz_1',
            outcome: 'sent',
            reason: null,
            at: ATTACK.departedAt,
            villageId: 377,
            attack: {
              group: 'fast',
              village: ATTACK.target,
              playerId: 8,
              distance: 5,
              firstVisit: false,
              wall: 0,
              buildingsKnown: true,
              expected: 114,
              units: ATTACK.units,
              capacity: 160,
              arrivesAt: ATTACK.arrivesAt,
              returnsAt: ATTACK.returnsAt,
              score: 50,
            },
            confirmation: null,
            commandId: 55,
            arrivesAt: ATTACK.arrivesAt,
            returnsAt: ATTACK.returnsAt,
            report: null,
          },
        ],
      },
    ],
  };
  const showMovements = () =>
    showMap({
      'GET /api/game/pl236': { body: GAME },
      'GET /api/game/pl236/farming': { body: FARMING },
    });
  /** Where the arrow is: halfway, in the middle of (485.5|544). */
  const ARROW = pixelOf(485.5, 544);

  it('shows the troops on their way, with the attack’s details while the pointer is on its arrow', async () => {
    showMovements();
    const map = await theMap();
    const legend = screen.getByRole('list', { name: 'Legenda' });
    expect(await within(legend).findByText('Twoje ataki')).toBeInTheDocument();
    expect(within(legend).getByText('Twoje zwiady (same zwiadowcy)')).toBeInTheDocument();

    fireEvent.pointerMove(map, ARROW);

    expect(screen.getByText('Atak na Stare Miasto (487|546)')).toBeInTheDocument();
    expect(screen.getByText('Z wioski Warschau (484|542)')).toBeInTheDocument();
    expect(
      screen.getByText(/^Na miejscu o \d{2}:\d{2}:\d{2}, za 0:(09|10):\d{2}$/),
    ).toBeInTheDocument();
    expect(screen.getByText(/^Powrót o \d{2}:\d{2}:\d{2}$/)).toBeInTheDocument();
    expect(screen.getByText('Zwiadowca 1, Lekki kawalerzysta 2')).toBeInTheDocument();
    expect(screen.getByText(wholeText('Ładowność 160 · spodziewany łup 114'))).toBeInTheDocument();
    // Not the village tooltip: there is no village under the arrow anyway.
    expect(screen.queryByText('416 pkt')).not.toBeInTheDocument();

    fireEvent.pointerMove(map, pixelOf(490, 548));
    expect(screen.queryByText('Atak na Stare Miasto (487|546)')).not.toBeInTheDocument();
  });

  it('opens the village the troops are going to when their arrow is clicked', async () => {
    showMovements();
    const map = await theMap();
    await within(screen.getByRole('list', { name: 'Legenda' })).findByText('Twoje ataki');

    fireEvent.click(map, ARROW);

    expect(await screen.findByRole('region', { name: 'Stare Miasto' })).toBeInTheDocument();
  });
});
