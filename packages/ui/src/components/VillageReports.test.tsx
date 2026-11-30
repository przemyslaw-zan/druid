import type { Report, VillageEstimate } from '@druid/shared';
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { mockApi, renderWithProviders, wholeText } from '../test/render';
import { VillageReports } from './VillageReports';

const WARSCHAU = { id: 377, name: 'Warschau', x: 484, y: 542 };
const TARGET = { id: 1294, name: 'Wioska barbarzyńska', x: 484, y: 544 };

function report(id: number, at: string, details: Partial<Report> = {}): Report {
  return {
    id,
    at,
    from: WARSCHAU,
    target: TARGET,
    targetPlayerId: 0,
    sent: { spear: 10, sword: 5, spy: 1 },
    lost: {},
    defender: { units: {}, lost: {} },
    loot: { resources: { wood: 94, stone: 94, iron: 14 }, carried: 202, capacity: 325 },
    spy: null,
    ...details,
  };
}

const SCOUTED = report(285695, '2026-11-27T13:40:27.306Z', {
  spy: {
    resources: { wood: 0, stone: 0, iron: 0 },
    buildings: { main: 1, wood: 1, stone: 1, storage: 3, hide: 1 },
    unitsAway: {},
  },
});
const UNSCOUTED = report(245000, '2026-11-27T09:00:00.000Z', { lost: { spear: 2 } });
const SCOUTING_ONLY = report(244098, '2026-11-27T08:37:08.527Z', {
  sent: { spy: 1 },
  loot: null,
  spy: { resources: { wood: 2, stone: 13, iron: 2 }, buildings: null, unitsAway: null },
});

const KNOWN: VillageEstimate = {
  firstVisit: false,
  expected: 93,
  estimate: 119,
  resources: { wood: 60, stone: 40, iron: 19 },
  confidence: 0.78,
  perHour: 70,
  buildingsKnown: true,
  lastReportAt: '2026-11-27T13:40:27.306Z',
  excluded: null,
};

function show(
  reports: Report[],
  {
    predictions = {},
    estimate = null,
  }: { predictions?: Record<string, number>; estimate?: VillageEstimate | null } = {},
) {
  mockApi({
    'GET /api/game/pl236/villages/1294/reports': { body: { reports, predictions, estimate } },
  });
  return renderWithProviders(
    <VillageReports world="pl236" villageId={1294} villageName="Wioska barbarzyńska" />,
  );
}

describe('VillageReports', () => {
  it('lists the attacks on the village, telling “nothing left” from “not scouted”', async () => {
    show([SCOUTED, UNSCOUTED, SCOUTING_ONLY], { predictions: { '285695': 220 } });

    const table = await screen.findByRole('table', {
      name: 'Raporty z ataków na wioskę Wioska barbarzyńska, od najnowszego',
    });
    const [, scouted, unscouted, scoutingOnly] = within(table).getAllByRole('row');
    expect(scouted).toHaveTextContent('202 z 325');
    expect(scouted).toHaveTextContent('Drewno 94 · Glina 94 · Żelazo 14');
    expect(scouted).toHaveTextContent(/nie ma220$/);
    expect(unscouted).toHaveTextContent('bez zwiadu');
    expect(unscouted).toHaveTextContent('Straty: Pikinier 2');
    // Nothing to predict from before the first report.
    expect(unscouted).toHaveTextContent(/—$/);
    expect(scoutingOnly).toHaveTextContent('sam zwiad');
    expect(scoutingOnly).toHaveTextContent('Drewno 2 · Glina 13 · Żelazo 2');
  });

  it('gives the buildings the latest scout saw, a missing one being level 0', async () => {
    show([UNSCOUTED, SCOUTED]);

    expect(
      await screen.findByText(
        /^Budynki według raportu z 27 lis 2026, \d{2}:40: Tartak 1, Cegielnia 1, Huta żelaza 0, Spichlerz 3, Schowek 1$/,
      ),
    ).toBeInTheDocument();
  });

  it('says the buildings are unknown when no attack took a scout', async () => {
    show([UNSCOUTED]);

    expect(
      await screen.findByText('Budynki nieznane: żaden raport nie miał zwiadu.'),
    ).toBeInTheDocument();
  });

  it('says what the village holds now, after the discount for the age of the news', async () => {
    show([SCOUTED], { estimate: KNOWN });

    expect(
      await screen.findByText(wholeText(/^Teraz około 93: szacunek 119 przy pewności 78%\./)),
    ).toBeInTheDocument();
    expect(screen.getByText('Drewno 60 · Glina 40 · Żelazo 19')).toBeInTheDocument();
    expect(screen.getByText(wholeText('Produkcja 70 na godzinę.'))).toBeInTheDocument();
  });

  it('expects a first attack’s usual haul from a village with no reports', async () => {
    show([], {
      estimate: {
        ...KNOWN,
        firstVisit: true,
        expected: 26,
        estimate: null,
        resources: null,
        confidence: null,
        buildingsKnown: false,
        lastReportAt: null,
      },
    });

    expect(
      await screen.findByText(
        wholeText(
          'Druid nie ma o niej danych z raportów. Pierwszy atak na wioskę przynosi zwykle około 26.',
        ),
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('says why the plan leaves the village out', async () => {
    show([UNSCOUTED], { estimate: { ...KNOWN, excluded: 'losses', lastReportAt: UNSCOUTED.at } });

    expect(
      await screen.findByText(/^Pominięta w planie: straty w raporcie z 27 lis 2026, \d{2}:00\.$/),
    ).toBeInTheDocument();
  });

  it('shows nothing for a village that isn’t farmed and was never attacked', async () => {
    const { container } = show([]);

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(container).toBeEmptyDOMElement();
  });
});
