import type { MapStatus, World } from '@druid/shared';
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { mockApi, renderWithProviders, SHOWN } from '../test/render';
import { MapCard } from './MapCard';

const MIRRORED: MapStatus = {
  world: 'pl236',
  villages: 8329,
  barbarianVillages: 4350,
  players: 3979,
  mapTime: '2026-11-27T00:17:22.000Z',
  lastChanges: 1234,
  checkedAt: '2026-11-27T00:20:00.000Z',
  nextCheckAt: '2026-11-27T00:30:00.000Z',
};

function showMap(worlds: MapStatus[], world: World | null = SHOWN.world) {
  mockApi({
    'GET /api/map': { body: { worlds } },
    // The map view below the status: nobody's villages are known yet.
    'GET /api/map/pl236/accounts': { body: { accounts: [] } },
    'GET /api/map/pl236/villages': { body: { villages: [], players: [], allies: [] } },
  });
  renderWithProviders(<MapCard world={world} selected={null} onOpenVillage={() => undefined} />);
}

describe('MapCard', () => {
  it('shows what each world’s copy of the map holds', async () => {
    showMap([MIRRORED]);

    expect(await screen.findByRole('heading', { name: 'Świat 236' })).toBeInTheDocument();
    const status = screen.getByText(/^Stan z /);
    expect(status).toHaveTextContent(/^Stan z 27 lis 2026, \d{2}:17 · /);
    // Polish leaves four-digit numbers ungrouped: 8329, but 12 345.
    expect(status).toHaveTextContent('Wioski: 8329 (barbarzyńskie: 4350) · gracze: 3979');
    expect(status).toHaveTextContent('Zmienione wioski w ostatniej aktualizacji: 1234');
    expect(status).toHaveTextContent(/Następne sprawdzenie: \d{2}:\d{2}:\d{2}$/);
  });

  it('starts the map at the world’s centre while no account’s village is on it', async () => {
    showMap([MIRRORED]);

    expect(
      await screen.findByRole('application', { name: 'Mapa świata, środek: 500|500' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Moja wioska' })).not.toBeInTheDocument();
  });

  it('says the map comes with the first account', async () => {
    showMap([], null);

    expect(await screen.findByText('Mapa pojawi się po dodaniu konta.')).toBeInTheDocument();
  });

  it('waits for the first download of a world just added', async () => {
    showMap([]);

    expect(await screen.findByRole('heading', { name: 'Świat 236' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Pobieranie mapy…');
  });

  it('shows that the first download is under way', async () => {
    showMap([{ ...MIRRORED, villages: 0, mapTime: null, lastChanges: null }]);

    expect(await screen.findByText('Pobieranie mapy…')).toBeInTheDocument();
  });

  it('shows why the map could not be updated, with what it still has', async () => {
    showMap([
      {
        ...MIRRORED,
        error: {
          key: 'errors.mapDownloadFailed',
          params: { world: 'pl236', detail: 'answered 503' },
        },
      },
    ]);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Nie udało się pobrać mapy świata pl236: answered 503',
    );
    expect(screen.getByText(/^Stan z 27 lis 2026/)).toBeInTheDocument();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });
});
