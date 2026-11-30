import type { Report, Translator, VillageEstimate } from '@druid/shared';
import { useQuery } from '@tanstack/react-query';
import { api, errorText } from '../api';
import { useI18n } from '../i18n';
import { unitList, unitOrder } from '../lib/game';
import { rich } from '../lib/rich';
import { ResourceAmounts, ResourceTotal } from './ResourceIcon';

/** The buildings that decide how much a village has to take: production, storage, hiding. */
const FARM_BUILDINGS = ['wood', 'stone', 'iron', 'storage', 'hide'] as const;

/**
 * What Druid expects the village holds now, and the reports of the user's attacks on it,
 * newest first, each beside what the estimate predicted it would find. Without a scout a
 * report can't say what was left or which buildings the village has, so that stays unknown.
 */
export function VillageReports({
  world,
  villageId,
  villageName,
}: {
  world: string;
  villageId: number;
  villageName: string;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  const reports = useQuery({
    queryKey: ['game', world, 'reports', villageId],
    queryFn: () => api.getVillageReports(world, villageId),
  });

  if (reports.isPending) return null;
  if (reports.isError) {
    return (
      <p role="alert" className="text-sm text-critical-ink">
        {errorText(reports.error, i18n)}
      </p>
    );
  }
  const { estimate, predictions } = reports.data;
  const list = reports.data.reports;
  const order = unitOrder(null);
  const withBuildings = list.find((report) => report.spy?.buildings);

  return (
    <>
      {estimate && <Forecast estimate={estimate} />}
      {list.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-sm font-semibold">{t('village.reports')}</h4>
          {/* On a narrow screen the table scrolls sideways rather than squeezing its columns. */}
          <div className="max-h-64 overflow-auto rounded-md border border-line">
            <table className="w-full min-w-[34rem] text-left text-sm">
              <caption className="sr-only">
                {t('village.reportsLabel', { village: villageName })}
              </caption>
              <thead className="sticky top-0 bg-surface text-xs text-ink-2">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t('village.when')}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t('village.loot')}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t('village.spied')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    {t('village.predicted')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {list.map((report) => (
                  <tr key={report.id} className="align-top">
                    <td className="px-3 py-1.5 whitespace-nowrap tabular-nums">
                      {i18n.formatDateTime(report.at)}
                    </td>
                    <td className="px-3 py-1.5">
                      {report.loot ? (
                        <>
                          <ResourceTotal>
                            {t('village.lootCarried', {
                              carried: report.loot.carried,
                              capacity: report.loot.capacity,
                            })}
                          </ResourceTotal>
                          <span className="block text-xs text-ink-2">
                            <ResourceAmounts resources={report.loot.resources} />
                          </span>
                        </>
                      ) : (
                        <span className="text-ink-2">{t('village.scoutingOnly')}</span>
                      )}
                      {Object.keys(report.lost).length > 0 && (
                        <span className="block text-xs text-critical-ink">
                          {t('village.losses', { units: unitList(report.lost, order, t) })}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-1.5">{spied(report, t)}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">
                      {predictions[String(report.id)] === undefined ? (
                        '—'
                      ) : (
                        <ResourceTotal>
                          {i18n.formatNumber(predictions[String(report.id)] ?? 0)}
                        </ResourceTotal>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-ink-2">
            {withBuildings?.spy?.buildings
              ? t('village.buildings', {
                  date: i18n.formatDateTime(withBuildings.at),
                  buildings: buildingList(withBuildings.spy.buildings, t),
                })
              : t('village.buildingsUnknown')}
          </p>
        </div>
      )}
    </>
  );
}

/** What the village holds now, as far as the reports tell, and why it may be left out. */
function Forecast({ estimate }: { estimate: VillageEstimate }) {
  const i18n = useI18n();
  const { t } = i18n;
  return (
    <div className="space-y-1 text-sm">
      <h4 className="font-semibold">{t('village.estimate')}</h4>
      {estimate.firstVisit || estimate.estimate === null || estimate.confidence === null ? (
        <p>
          {rich(
            (marks) =>
              t(estimate.firstVisit ? 'village.firstVisitEstimate' : 'village.noEstimate', marks),
            { expected: <ResourceTotal>{i18n.formatNumber(estimate.expected)}</ResourceTotal> },
          )}
        </p>
      ) : (
        <>
          <p>
            {rich(
              (marks) =>
                t('village.estimateNow', {
                  estimate: estimate.estimate ?? 0,
                  percent: Math.round((estimate.confidence ?? 0) * 100),
                  ...marks,
                }),
              { expected: <ResourceTotal>{i18n.formatNumber(estimate.expected)}</ResourceTotal> },
            )}
            {estimate.resources && (
              <span className="block text-xs text-ink-2">
                <ResourceAmounts resources={estimate.resources} />
              </span>
            )}
          </p>
          <p className="text-xs text-ink-2">
            {rich(
              (marks) =>
                t(
                  estimate.buildingsKnown ? 'village.production' : 'village.productionTypical',
                  marks,
                ),
              { perHour: <ResourceTotal>{i18n.formatNumber(estimate.perHour)}</ResourceTotal> },
            )}
          </p>
        </>
      )}
      {estimate.excluded && estimate.lastReportAt && (
        <p className="text-critical-ink">
          {t('village.excluded', {
            reason: t(`plan.reason.${estimate.excluded}`, {
              date: i18n.formatDateTime(estimate.lastReportAt),
            }),
          })}
        </p>
      )}
    </div>
  );
}

/** What the scouts saw was left: unknown without one, "nie ma" when nothing. */
function spied(report: Report, t: Translator['t']) {
  if (!report.spy) return <span className="text-ink-2">{t('village.notScouted')}</span>;
  const { resources } = report.spy;
  if (!resources) return <span className="text-ink-2">{t('village.notSeen')}</span>;
  if (resources.wood + resources.stone + resources.iron === 0) return t('village.nothingLeft');
  return <ResourceAmounts resources={resources} />;
}

/** "Tartak 1, Cegielnia 1, Huta żelaza 0, …"; the wall only when there is one. */
function buildingList(levels: Record<string, number>, t: Translator['t']): string {
  const shown = (levels.wall ?? 0) > 0 ? [...FARM_BUILDINGS, 'wall' as const] : FARM_BUILDINGS;
  return shown
    .map((id) => t('game.amount', { name: t(`buildings.${id}`), count: levels[id] ?? 0 }))
    .join(', ');
}
