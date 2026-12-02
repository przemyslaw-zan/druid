import type { FarmDay, FarmStats, RelicFind } from '@druid/shared';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { infoAbout, mockApi, renderWithProviders, SHOWN, wholeText } from '../test/render';
import { FarmStatsCard } from './FarmStatsCard';

function day(date: string, details: Partial<FarmDay> = {}): FarmDay {
  return {
    date,
    loot: { druid: 0, manual: 0 },
    attacks: 0,
    carried: 0,
    capacity: 0,
    runningHours: 0,
    farmingHours: 0,
    allottedHours: 0,
    ...details,
  };
}

const DAYS = [
  day('2026-11-26', {
    loot: { druid: 1200, manual: 300 },
    attacks: 10,
    carried: 1200,
    capacity: 1600,
    runningHours: 10,
    farmingHours: 4000,
    allottedHours: 8000,
  }),
  day('2026-11-27', {
    loot: { druid: 800, manual: 0 },
    attacks: 8,
    carried: 800,
    capacity: 1000,
    runningHours: 5,
    farmingHours: 2000,
    allottedHours: 4000,
  }),
  // Today, nothing yet.
  day('2026-11-28'),
];

function withStats(days: FarmDay[], relics: RelicFind[] = []) {
  const stats: FarmStats = { world: 'pl236', accounts: [{ username: 'Gracz_1', days, relics }] };
  return mockApi({ 'GET /api/game/pl236/stats': { body: stats } });
}

function chart(name: string): HTMLElement {
  return screen.getByRole('img', { name });
}

function dayIn(name: string, date: string): Element {
  const target = chart(name).querySelector(`rect[data-day="${date}"]`);
  if (!target) throw new Error(`No ${date} in ${name}`);
  return target;
}

describe('FarmStatsCard', () => {
  it('shows each day’s loot, how much the units were out and how full they came back', async () => {
    withStats(DAYS);

    renderWithProviders(<FarmStatsCard current={SHOWN} />);

    expect(await screen.findByText(wholeText('razem 2300'))).toBeInTheDocument();
    expect(
      chart('Zrabowane surowce dzień po dniu: z ataków Druida i z Twoich'),
    ).toBeInTheDocument();
    expect(chart('Wykorzystanie wojska dzień po dniu')).toBeInTheDocument();
    expect(chart('Zapełnienie ładowności dzień po dniu')).toBeInTheDocument();
    // For all the days: weighted by what there was, not an average of the days.
    expect(screen.getByText('średnio 50%')).toBeInTheDocument();
    expect(screen.getByText('średnio 77%')).toBeInTheDocument();
    const legend = screen.getByRole('list');
    expect(within(legend).getByText('Ataki Druida').parentElement).toHaveTextContent(
      'Ataki Druida2000',
    );
    expect(within(legend).getByText('Twoje ataki').parentElement).toHaveTextContent(
      'Twoje ataki300',
    );
  });

  it('shows a day’s figures in the chart pointed at', async () => {
    withStats(DAYS);
    const user = userEvent.setup();
    renderWithProviders(<FarmStatsCard current={SHOWN} />);
    await screen.findByText(wholeText('razem 2300'));

    await user.hover(
      dayIn('Zrabowane surowce dzień po dniu: z ataków Druida i z Twoich', '2026-11-26'),
    );
    expect(screen.getByText('czw., 26 lis')).toBeInTheDocument();
    expect(screen.getByText('1200')).toBeInTheDocument();

    await user.hover(dayIn('Wykorzystanie wojska dzień po dniu', '2026-11-27'));
    expect(screen.queryByText('czw., 26 lis')).not.toBeInTheDocument();
    expect(screen.getByText('pt., 27 lis')).toBeInTheDocument();
    expect(screen.getByText('wysyłanie włączone przez 5 h 0 min')).toBeInTheDocument();

    await user.hover(dayIn('Zapełnienie ładowności dzień po dniu', '2026-11-28'));
    expect(screen.getByText('sob., 28 lis, dziś')).toBeInTheDocument();
    expect(screen.getByText('0 ataków')).toBeInTheDocument();
  });

  it('shows the same figures as a table, newest day first', async () => {
    withStats(DAYS);
    const user = userEvent.setup();
    renderWithProviders(<FarmStatsCard current={SHOWN} />);

    await user.click(await screen.findByRole('button', { name: 'Pokaż jako tabelę' }));

    const table = screen.getByRole('table', { name: 'Skuteczność farmienia dzień po dniu' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((row) => row.textContent)).toEqual([
      'sob., 28 lis000———',
      'pt., 27 lis8000880%50%5 h 0 min',
      'czw., 26 lis12003001075%50%10 h 0 min',
    ]);
    await user.click(screen.getByRole('button', { name: 'Ukryj tabelę' }));
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('lists the relics the attacks found, newest first, and on which try', async () => {
    withStats(DAYS, [
      { name: 'Tandetny topór', at: '2026-11-28T00:41:40.476Z', tries: 2 },
      { name: 'Tandetna włócznia', at: '2026-11-27T08:35:33.238Z', tries: null },
    ]);

    renderWithProviders(<FarmStatsCard current={SHOWN} />);

    const list = await screen.findByRole('list', { name: 'Znalezione relikty' });
    const [axe, spear] = within(list).getAllByRole('listitem');
    expect(axe).toHaveTextContent(/^Tandetny topór.*2026.*w 2\. próbie$/);
    // Its (i) explains why.
    expect(spear).toHaveTextContent(/^Tandetna włócznia.*2026.*próby nieznane/);
    expect(infoAbout('Znalezione relikty')).toHaveTextContent('co najmniej 5% ludności wioski');
    expect(infoAbout('próby nieznane')).toHaveTextContent('Druid nie znał wtedy ludności wioski');
  });

  it('lists no relics while none were found', async () => {
    withStats(DAYS);

    renderWithProviders(<FarmStatsCard current={SHOWN} />);

    await screen.findByText(wholeText('razem 2300'));
    expect(screen.queryByRole('list', { name: 'Znalezione relikty' })).not.toBeInTheDocument();
  });

  it('says when there is nothing to show yet', async () => {
    withStats([]);

    renderWithProviders(<FarmStatsCard current={SHOWN} />);

    expect(
      await screen.findByText('Statystyki pojawią się, gdy Druid wyśle pierwsze ataki.'),
    ).toBeInTheDocument();
  });
});
