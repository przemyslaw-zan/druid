import type { MapPlayer, MapVillage, VillageChange } from '@druid/shared';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { api, errorText } from '../api';
import { useI18n } from '../i18n';
import { continent, distance } from '../lib/map';
import { PointsChart } from './PointsChart';
import { Button } from './ui';
import { VillageReports } from './VillageReports';

/** One village of the map: where it is, whose it is, and how its points grew. */
export function VillagePanel({
  world,
  villageId,
  mapTime,
  home,
  color,
  ownerName,
  onShowOnMap,
}: {
  world: string;
  villageId: number;
  /** When the map was last updated: the end of the chart's time axis. */
  mapTime: string;
  /** The user's village distances are measured from, if they have one here. */
  home: MapVillage | undefined;
  color: string;
  /** The current owner, as the map shows it. */
  ownerName: string;
  /** Back to the map, with the village in the middle. */
  onShowOnMap: () => void;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  const headingId = useId();
  const [asTable, setAsTable] = useState(false);
  const details = useQuery({
    queryKey: ['map', world, 'village', villageId],
    queryFn: () => api.getVillage(world, villageId),
  });

  if (details.isPending) return <p className="text-sm text-ink-2">{t('village.loading')}</p>;
  if (details.isError) {
    return (
      <p role="alert" className="text-sm text-critical-ink">
        {errorText(details.error, i18n)}
      </p>
    );
  }

  const { village, history, players } = details.data;
  const names = new Map(players.map((player) => [player.id, player.name]));
  const first = history[0];

  return (
    <section aria-labelledby={headingId} className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <h3 id={headingId} className="font-semibold break-words">
          {village.name}
        </h3>
        <Button onClick={onShowOnMap} size="small">
          {t('village.showOnMap')}
        </Button>
      </div>

      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-ink-2">{t('village.coordinates')}</dt>
        <dd className="tabular-nums">
          {t('map.coordinatesText', { x: String(village.x), y: String(village.y) })} ·{' '}
          {t('map.continent', { continent: String(continent(village)) })}
        </dd>
        <dt className="text-ink-2">{t('village.owner')}</dt>
        <dd>{ownerName}</dd>
        <dt className="text-ink-2">{t('village.points')}</dt>
        <dd className="tabular-nums">{t('map.villagePoints', { points: village.points })}</dd>
        {home && home.id !== village.id && (
          <>
            <dt className="text-ink-2">{t('village.distance')}</dt>
            <dd className="tabular-nums">
              {t('map.fromHome', {
                distance: t('map.squares', { count: roundTenth(distance(home, village)) }),
                village: home.name,
              })}
            </dd>
          </>
        )}
      </dl>

      <VillageReports world={world} villageId={village.id} villageName={village.name} />

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-semibold">{t('village.pointsOverTime')}</h4>
          {history.length >= 2 && (
            <Button aria-pressed={asTable} onClick={() => setAsTable(!asTable)} size="small">
              {asTable ? t('village.showChart') : t('village.showTable')}
            </Button>
          )}
        </div>
        {history.length < 2 || !first ? (
          <p className="text-sm text-ink-2">
            {t('village.notEnoughHistory', { date: i18n.formatDateTime(first?.at ?? mapTime) })}
          </p>
        ) : asTable ? (
          <HistoryTable history={history} names={names} />
        ) : (
          <>
            <PointsChart
              history={history}
              until={mapTime}
              color={color}
              label={t('village.chartLabel', { village: village.name })}
            />
            <p className="text-xs text-ink-2">
              {t('village.historySince', { date: i18n.formatDateTime(first.at) })}
            </p>
          </>
        )}
      </div>

      <Owners history={history} names={names} />
    </section>
  );
}

function HistoryTable({
  history,
  names,
}: {
  history: VillageChange[];
  names: Map<number, MapPlayer['name']>;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  return (
    <div className="max-h-64 overflow-y-auto rounded-md border border-line">
      <table className="w-full text-left text-sm">
        <thead className="sticky top-0 bg-surface text-xs text-ink-2">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              {t('village.when')}
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              {t('village.points')}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {t('village.owner')}
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {[...history].reverse().map((change) => (
            <tr key={change.at}>
              <td className="px-3 py-1.5 tabular-nums">{i18n.formatDateTime(change.at)}</td>
              <td className="px-3 py-1.5 text-right tabular-nums">
                {t('map.villagePoints', { points: change.points })}
              </td>
              <td className="px-3 py-1.5">{ownerOf(change.playerId, names, t('map.noOwner'))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Everyone who held the village, oldest first; shown once it has changed hands. */
function Owners({ history, names }: { history: VillageChange[]; names: Map<number, string> }) {
  const i18n = useI18n();
  const { t } = i18n;
  const spells = history.filter(
    (change, index) => index === 0 || history[index - 1]?.playerId !== change.playerId,
  );
  if (spells.length < 2) return null;
  return (
    <div className="space-y-1">
      <h4 className="text-sm font-semibold">{t('village.ownerChanges')}</h4>
      <ol className="space-y-0.5 text-sm">
        {spells.map((spell) => (
          <li key={spell.at}>
            {ownerOf(spell.playerId, names, t('map.noOwner'))}{' '}
            <span className="text-ink-2">
              {t('village.ownerSince', { date: i18n.formatDateTime(spell.at) })}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function ownerOf(playerId: number, names: Map<number, string>, nobody: string): string {
  return playerId === 0 ? nobody : (names.get(playerId) ?? `#${playerId}`);
}

function roundTenth(value: number): number {
  return Math.round(value * 10) / 10;
}
