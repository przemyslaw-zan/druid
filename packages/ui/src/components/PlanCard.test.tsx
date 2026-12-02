import type {
  Attempt,
  FarmPlan,
  Farming,
  FarmStatus,
  GamePlan,
  PlannedAttack,
  RankedVillage,
} from '@druid/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { infoAbout, mockApi, renderWithProviders, SHOWN } from '../test/render';
import { PlanCard } from './PlanCard';

const WARSCHAU = { id: 377, name: 'Warschau', x: 484, y: 542 };
const barbarian = (id: number, x: number, y: number) => ({
  id,
  name: 'Wioska barbarzyńska',
  x,
  y,
});

function ranked(id: number, x: number, y: number, details: Partial<RankedVillage>): RankedVillage {
  return {
    village: barbarian(id, x, y),
    playerId: 0,
    distance: 2,
    firstVisit: false,
    expected: 93,
    claimed: 0,
    estimate: 119,
    confidence: 0.78,
    lastReportAt: '2026-11-27T13:40:27.306Z',
    buildingsKnown: true,
    wall: 0,
    hoursAway: 0.67,
    score: 45.96,
    ...details,
  };
}

const PLAN: FarmPlan = {
  generatedAt: '2026-11-27T15:00:00.000Z',
  village: WARSCHAU,
  home: { light: 5, spy: 2 },
  faith: true,
  attacks: [
    {
      group: 'fast',
      village: barbarian(4000, 486, 540),
      playerId: 0,
      distance: 2.8,
      firstVisit: true,
      wall: 0,
      buildingsKnown: false,
      expected: 0,
      units: { spy: 1 },
      capacity: 0,
      arrivesAt: '2026-11-27T15:25:12.000Z',
      returnsAt: '2026-11-27T15:50:24.000Z',
      score: 0,
      kind: 'scout',
    },
    {
      group: 'fast',
      village: barbarian(856, 481, 540),
      playerId: 0,
      distance: 3.6,
      firstVisit: false,
      wall: 1,
      buildingsKnown: true,
      expected: 114,
      units: { light: 4 },
      capacity: 320,
      arrivesAt: '2026-11-27T15:36:00.000Z',
      returnsAt: '2026-11-27T16:12:00.000Z',
      score: 51.84,
    },
  ],
  ranking: {
    fast: [
      ranked(856, 481, 540, {
        expected: 114,
        estimate: 360,
        confidence: 0.32,
        score: 51.84,
        hoursAway: 1.2,
      }),
      ranked(4001, 486, 541, { expected: 46, estimate: 60, confidence: 0.4, score: 23.68 }),
    ],
    slow: [ranked(1294, 484, 544, { score: 37.68, hoursAway: 1.47, claimed: 1000 })],
  },
  dry: 1,
  excluded: [
    {
      village: barbarian(602, 482, 541),
      playerId: 0,
      distance: 2.2,
      reason: 'wall',
      reportId: 286494,
      reportAt: '2026-11-27T13:46:09.035Z',
    },
  ],
  model: {
    halfLifeHours: 5.2,
    comparisons: 21,
    firstVisitHaul: 46,
    firstVisits: 11,
    extraHours: 1,
  },
  scouting: { farmed: 4.5, reach: 5.5, villages: 36, due: 12, scoutsOut: 3 },
  outOfRange: [],
  relics: null,
};
/** The plan's lone scout, and its raid. */
const [SCOUTING, RAID] = PLAN.attacks as [PlannedAttack, PlannedAttack];

const OFF: FarmStatus = {
  mode: 'off',
  state: 'off',
  nextAt: null,
  nextReason: null,
  error: null,
  lastCycle: null,
};

const farmingOf = (status: FarmStatus = OFF, recent: Attempt[] = []): Farming => ({
  world: 'pl236',
  accounts: [{ username: 'Gracz_1', status, recent }],
});

function show(plan: GamePlan, routes = {}, farming = farmingOf(), current = SHOWN) {
  const calls = mockApi({
    'GET /api/game/pl236/plan': { body: plan },
    'GET /api/game/pl236/farming': { body: farming },
    ...routes,
  });
  renderWithProviders(<PlanCard current={current} />);
  return calls;
}

const planned = (farm: FarmPlan | null, whitelist: GamePlan['whitelist'] = []): GamePlan => ({
  world: 'pl236',
  accounts: [{ username: 'Gracz_1', plan: farm }],
  whitelist,
});

describe('PlanCard', () => {
  it('waits for the game to be read first', async () => {
    show(planned(null));

    expect(await screen.findByText(/^Plan pojawi się, gdy Druid odczyta grę/)).toBeInTheDocument();
  });

  it('shows the account chosen above the tabs', async () => {
    const both = planned(PLAN);
    both.accounts.push({ username: 'Gracz_2', plan: null });
    show(both, {}, farmingOf(), { ...SHOWN, account: { ...SHOWN.account, username: 'Gracz_2' } });

    expect(await screen.findByText(/^Plan pojawi się, gdy Druid odczyta grę/)).toBeInTheDocument();
    expect(
      screen.queryByRole('table', { name: 'Ataki, które Druid wysłałby teraz' }),
    ).not.toBeInTheDocument();
  });

  it('waits for an account', () => {
    mockApi({});
    renderWithProviders(<PlanCard current={null} />);

    expect(screen.getByText('Plan pojawi się po dodaniu konta.')).toBeInTheDocument();
  });

  it('lists the attacks Druid would send now, made of the units at home', async () => {
    show(planned(PLAN));

    const from = await screen.findByText(
      /^Z wioski Warschau \(484\|542\), z jednostek w niej: Zwiadowca 2, Lekki kawalerzysta 5\./,
    );
    expect(from).toHaveTextContent('Jej wojska są w zasięgu kościoła i walczą pełną siłą.');
    expect(infoAbout('Następne ataki')).toHaveTextContent(
      'Każdy atak jest na tyle silny, by wygrać bez strat nawet przy najgorszym szczęściu (−25%).',
    );
    const table = screen.getByRole('table', { name: 'Ataki, które Druid wysłałby teraz' });
    const [, scouting, sized] = within(table).getAllByRole('row');
    // A lone scout looks at a village Druid knows nothing about; it brings news, not loot.
    expect(scouting).toHaveTextContent('Wioska barbarzyńska (486|540)Zwiad · nigdy niewidziana');
    expect(scouting).toHaveTextContent('Zwiadowca 1');
    expect(scouting).toHaveTextContent(/—$/);
    // A raid, sized to the wall a scout saw, with no scout along.
    expect(sized).toHaveTextContent('Wioska barbarzyńska (481|540)');
    expect(sized).toHaveTextContent('Szybkie (konnica) · mur 1');
    expect(sized).toHaveTextContent('Lekki kawalerzysta 4');
    expect(sized).not.toHaveTextContent('Zwiadowca');
    expect(sized).toHaveTextContent('114 z 320');
  });

  it('ranks the villages for each unit group, the fast one first', async () => {
    show(planned(PLAN));

    const fast = await screen.findByRole('table', {
      name: 'Najlepsze wioski dla grupy: Szybkie (konnica)',
    });
    const [, best, next] = within(fast).getAllByRole('row');
    expect(best).toHaveTextContent('szacunek 360 · pewność 32%');
    expect(best).toHaveTextContent('1 h 12 min');
    expect(best).toHaveTextContent(/52$/);
    expect(next).toHaveTextContent('szacunek 60 · pewność 40%');

    await userEvent.click(screen.getByRole('button', { name: 'Wolne (piechota)' }));

    const slow = screen.getByRole('table', {
      name: 'Najlepsze wioski dla grupy: Wolne (piechota)',
    });
    const [, shared] = within(slow).getAllByRole('row');
    expect(shared).toHaveTextContent('Wioska barbarzyńska (484|544)');
    // An attack on its way gets there later and would carry most of it anyway.
    expect(shared).toHaveTextContent('szacunek 119 · pewność 78% · 1000 dla ataków już w drodze');
  });

  it('says how relic hunting stands, and marks the attack big enough for a relic', async () => {
    const relic = { ...RAID, relic: true as const };
    const relics = {
      found: 1,
      limit: 2,
      population: 746,
      needed: 38,
      onTheWay: false,
      tries: { count: 2, sinceFind: true },
      gathering: null,
    };
    show(planned({ ...PLAN, attacks: [SCOUTING, relic], relics }));

    expect(
      await screen.findByText(
        'Relikty dziś: 1 z 2. Szansę na relikt daje atak z co najmniej 38 ludności (5% z 746). Od ostatniego reliktu były 2 próby.',
      ),
    ).toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'Ataki, które Druid wysłałby teraz' });
    // After the scout's row, the raid's.
    expect(within(table).getAllByRole('row')[2]).toHaveTextContent(
      'Szybkie (konnica) · mur 1 · szansa na relikt',
    );
  });

  it('says when the day’s relics are found, and when one is on its way', async () => {
    const relics = {
      found: 2,
      limit: 2,
      population: 746,
      needed: 38,
      onTheWay: false,
      tries: { count: 3, sinceFind: true },
      gathering: null,
    };
    show(planned({ ...PLAN, relics }));

    // No tries once the day's are found: there are no more chances.
    expect(
      await screen.findByText('Relikty dziś: 2 z 2. Do północy Druid już ich nie szuka.'),
    ).toBeInTheDocument();
  });

  it('counts the tries since midnight while none is found yet', async () => {
    const relic = { ...RAID, relic: true as const };
    const relics = {
      found: 0,
      limit: 2,
      population: 746,
      needed: 38,
      onTheWay: false,
      tries: { count: 5, sinceFind: false },
      gathering: null,
    };
    show(planned({ ...PLAN, attacks: [SCOUTING, relic], relics }));

    expect(
      await screen.findByText(
        'Relikty dziś: 0 z 2. Szansę na relikt daje atak z co najmniej 38 ludności (5% z 746). Od północy było 5 prób.',
      ),
    ).toBeInTheDocument();
  });

  it('says which units Druid keeps home for a relic’s attack, and when they are all there', async () => {
    const relics = {
      found: 0,
      limit: 2,
      population: 746,
      needed: 38,
      onTheWay: false,
      // Not known: no count.
      tries: null,
      gathering: {
        group: 'slow' as const,
        units: { spear: 38, sword: 4 },
        at: '2026-11-27T15:30:00.000Z',
      },
    };
    show(planned({ ...PLAN, relics }));

    expect(
      await screen.findByText(
        /^Relikty dziś: 0 z 2\. Na atak z szansą na relikt \(38 ludności, 5% z 746\) Druid zbiera w domu: Pikinier 38, Miecznik 4; wszystkie będą o \d{2}:30:00\.$/,
      ),
    ).toBeInTheDocument();
  });

  it('says when the units that may farm can’t make a relic’s attack', async () => {
    const relics = {
      found: 0,
      limit: 2,
      population: 746,
      needed: 38,
      onTheWay: false,
      tries: { count: 1, sinceFind: false },
      gathering: null,
    };
    show(planned({ ...PLAN, relics }));

    expect(
      await screen.findByText(
        'Relikty dziś: 0 z 2. Atak z szansą na relikt potrzebuje 38 ludności (5% z 746), a jednostki, którymi Druid może farmić, tylu nie zbiorą. Od północy była 1 próba.',
      ),
    ).toBeInTheDocument();
  });

  it('says what the estimates rest on, and which villages are left out and why', async () => {
    show(planned(PLAN));

    await screen.findByRole('heading', { name: 'Najlepsze wioski' });
    // Behind the (i) by the ranking: how the score and the estimates are made.
    const model = infoAbout('Najlepsze wioski');
    expect(model).toHaveTextContent(
      /Szacunek traci połowę pewności co 5,2 h \(zmierzone na 21 raportach\); im starszy, tym bliżej mu do typowego łupu z pierwszego ataku\./,
    );
    expect(model).toHaveTextContent('Pierwszy atak na wioskę przynosi zwykle 46 (z 11 wiosek).');
    expect(model).toHaveTextContent(
      'Zwiadowcy pilnują budynków wiosek do 5,5 pola od wioski (wioski farmione regularnie sięgają 4,5 pola). Wioski w zasięgu: 36, w tym czekające na zwiad: 12. Zwiadowcy w drodze: 3.',
    );
    expect(model).toHaveTextContent(
      'Wioska, której punkty zmieniły się od ostatniego zwiadu albo której żaden zwiad nie widział, czeka na zwiad, a do tego czasu Druid jej nie atakuje.',
    );
    expect(
      screen.getByText('1 znana wioska ma na razie mniej niż najmniejszy łup.'),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByText('Pominięta 1 wioska'));
    expect(
      screen.getByText(
        /^Wioska barbarzyńska \(482\|541\): mur powyżej poziomu 5 według raportu z 27 lis 2026/,
      ),
    ).toBeInTheDocument();
  });

  it('says where scouting reaches before any village is farmed regularly', async () => {
    show(
      planned({ ...PLAN, scouting: { farmed: 0, reach: 3, villages: 4, due: 4, scoutsOut: 0 } }),
    );

    expect(
      await screen.findByText(
        /Zwiadowcy pilnują budynków wiosek do 3 pola od wioski \(żadna wioska nie jest jeszcze farmiona regularnie, więc od najbliższej\)\. Wioski w zasięgu: 4, w tym czekające na zwiad: 4\. Zwiadowcy w drodze: 0\./,
      ),
    ).toBeInTheDocument();
  });

  it('shows each player’s points, and who is out of range for now', async () => {
    const outOfRange = [{ playerId: 9, points: 36, ratio: 10, until: '2027-01-24T11:00:00.000Z' }];
    show(
      planned({ ...PLAN, outOfRange }, [
        { id: 9, name: 'Wróg', points: 36 },
        { id: 8, name: 'Gracz_2', points: 66 },
      ]),
    );

    const barred = await screen.findByText(
      /^poza zasięgiem do 24 sty 2027, \d{2}:00: masz ponad 10 razy więcej punktów$/,
    );
    expect(barred.closest('li')).toHaveTextContent('Wróg · 36 pkt');
    expect(screen.getByText('Gracz_2').closest('li')).toHaveTextContent(/^Gracz_2 · 66 pktUsuń/);
  });

  it('adds players to attack by name, and removes them', async () => {
    const calls = show(planned(PLAN, [{ id: 9, name: 'Wróg', points: 120 }]), {
      'POST /api/game/pl236/whitelist': {
        body: {
          whitelist: [
            { id: 9, name: 'Wróg', points: 120 },
            { id: 8, name: 'Gracz_2', points: 66 },
          ],
        },
      },
      'DELETE /api/game/pl236/whitelist/9': { body: { whitelist: [] } },
    });

    await userEvent.type(await screen.findByRole('textbox', { name: 'Nazwa gracza' }), 'Gracz_2');
    await userEvent.click(screen.getByRole('button', { name: 'Dodaj' }));
    await userEvent.click(screen.getByRole('button', { name: 'Usuń gracza Wróg' }));

    await waitFor(() =>
      expect(calls.filter((call) => call.method !== 'GET')).toEqual([
        { method: 'POST', path: '/api/game/pl236/whitelist', body: { name: 'Gracz_2' } },
        { method: 'DELETE', path: '/api/game/pl236/whitelist/9', body: undefined },
      ]),
    );
  });

  it('says when the map knows no such player', async () => {
    show(planned(PLAN), {
      'POST /api/game/pl236/whitelist': {
        status: 404,
        body: { error: { key: 'api.playerNotFound', params: { name: 'Nikt' } } },
      },
    });

    await userEvent.type(await screen.findByRole('textbox', { name: 'Nazwa gracza' }), 'Nikt');
    await userEvent.click(screen.getByRole('button', { name: 'Dodaj' }));

    expect(await screen.findByText('Na mapie świata nie ma gracza Nikt.')).toBeInTheDocument();
  });
});

describe('PlanCard: what the farming loop did', () => {
  const attempt = (id: number, details: Partial<Attempt>): Attempt => ({
    id,
    runId: '20261127-150000-abcd',
    username: 'Gracz_1',
    outcome: 'sent',
    reason: null,
    at: '2026-11-27T15:00:00.000Z',
    villageId: 377,
    attack: RAID,
    confirmation: { playerId: 0, durationSeconds: 2160, morale: 100, strength: 100 },
    commandId: 9001,
    arrivesAt: '2026-11-27T15:36:00.000Z',
    returnsAt: '2026-11-27T16:12:00.000Z',
    report: null,
    ...details,
  });

  it('sums up the last cycle; why it decided what it did stays in its log', async () => {
    const lastCycle = {
      runId: '20261127-150000-abcd',
      mode: 'live' as const,
      endedAt: '2026-11-27T15:00:30.000Z',
      outcome: 'completed' as const,
      sent: 3,
      tried: 0,
      skipped: 1,
    };
    show(planned(PLAN), {}, farmingOf({ ...OFF, mode: 'live', state: 'running', lastCycle }));

    expect(
      await screen.findByText(
        /^Ostatnie sprawdzenie o \d{2}:00:30: wysłane ataki: 3, pominięte: 1\.$/,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    // Where to play meanwhile.
    expect(infoAbout('Farmienie automatyczne')).toHaveTextContent(
      'w karcie Druida tylko przy wyłączonym farmieniu',
    );
  });

  it('lists the latest attacks, and what each brought back once its report came', async () => {
    show(
      planned(PLAN),
      {},
      farmingOf({ ...OFF, mode: 'live', state: 'waiting' }, [
        attempt(4, {
          report: { id: 500, at: '2026-11-27T15:36:00.000Z', carried: 98, capacity: 160, lost: {} },
        }),
        attempt(3, {}),
        attempt(2, { outcome: 'dry', commandId: null }),
        attempt(1, { outcome: 'skipped', reason: { key: 'farm.reason.ownerChanged' } }),
        attempt(6, {
          attack: SCOUTING,
          report: { id: 501, at: '2026-11-27T15:25:12.000Z', carried: 0, capacity: 0, lost: {} },
        }),
        attempt(5, { attack: SCOUTING }),
      ]),
    );

    const table = await screen.findByRole('table', {
      name: 'Ostatnie ataki Druida, od najnowszego',
    });
    const [, brought, onTheWay, tried, skipped, scoutBack, scoutOut] =
      within(table).getAllByRole('row');
    expect(brought).toHaveTextContent('Wioska barbarzyńska (481|540)');
    expect(brought).toHaveTextContent('Lekki kawalerzysta 4');
    expect(brought).toHaveTextContent('wysłany: przyniósł 98 z 160 (spodziewano się 114)');
    expect(onTheWay).toHaveTextContent('wysłany: spodziewany łup 114 · w drodze');
    expect(tried).toHaveTextContent('próba, niewysłany: spodziewany łup 114');
    expect(skipped).toHaveTextContent('pominięty: wioska należy teraz do gracza spoza listy');
    expect(scoutBack).toHaveTextContent('wysłany: zwiad wrócił z raportem');
    expect(scoutOut).toHaveTextContent('wysłany: zwiad · w drodze');
  });
});
