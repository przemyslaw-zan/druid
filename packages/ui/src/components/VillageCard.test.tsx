import type { MapStatus, VillageDetails, WorldMap } from '@druid/shared';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { mockApi, renderWithProviders } from '../test/render';
import { VillageCard } from './VillageCard';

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
  ],
  players: [[7, 'Gracz_1', 9]],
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

function showVillage(
  village: { world: string; id: number } | null,
  extra: Parameters<typeof mockApi>[0] = {},
) {
  mockApi({
    'GET /api/map': { body: { worlds: [STATUS] } },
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
    ...extra,
  });
  const onShowOnMap = vi.fn();
  const onOpenMap = vi.fn();
  renderWithProviders(
    <VillageCard village={village} onShowOnMap={onShowOnMap} onOpenMap={onOpenMap} />,
  );
  return { onShowOnMap, onOpenMap };
}

describe('VillageCard', () => {
  it('shows the village opened on the map: its points over time, also as a table', async () => {
    showVillage({ world: 'pl236', id: 4168 });

    const panel = await screen.findByRole('region', { name: 'Wioska barbarzyńska' });
    expect(within(panel).getByText('1 pole od Warschau')).toBeInTheDocument();
    expect(within(panel).getByText('brak (barbarzyńska)')).toBeInTheDocument();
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
  });

  it('goes back to the map with the village in the middle', async () => {
    const { onShowOnMap } = showVillage({ world: 'pl236', id: 4168 });

    await userEvent.click(await screen.findByRole('button', { name: 'Pokaż na mapie' }));

    expect(onShowOnMap).toHaveBeenCalledWith(
      'pl236',
      expect.objectContaining({ id: 4168, x: 483, y: 542 }),
    );
  });

  it('says when a village has no history to draw yet', async () => {
    showVillage(
      { world: 'pl236', id: 4168 },
      {
        'GET /api/map/pl236/villages/4168': {
          body: { ...HISTORY, history: HISTORY.history.slice(0, 1) },
        },
      },
    );

    expect(
      await screen.findByText(/^Wykres pojawi się, gdy punkty wioski się zmienią/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pokaż jako tabelę' })).not.toBeInTheDocument();
  });

  it('says how to open a village while none is, and leads to the map', async () => {
    const { onOpenMap } = showVillage(null);

    expect(screen.getByText(/^Kliknij wioskę na mapie/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Przejdź do mapy' }));
    expect(onOpenMap).toHaveBeenCalled();
  });

  it('says so when the map has no such village', async () => {
    showVillage({ world: 'pl236', id: 999 });

    expect(await screen.findByText('Tej wioski nie ma na mapie świata.')).toBeInTheDocument();
  });
});
