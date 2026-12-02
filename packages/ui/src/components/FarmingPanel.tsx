import type { Attempt, FarmCycleSummary, Farming } from '@druid/shared';
import { useI18n } from '../i18n';
import { unitOrder, villageText } from '../lib/game';
import { Units } from './UnitIcon';
import { InfoTip } from './InfoTip';
import { rich } from '../lib/rich';
import { ResourceTotal } from './ResourceIcon';

type AccountFarming = Farming['accounts'][number];

/**
 * What the account's farming loop did: its last cycle and its latest attacks, with what they
 * brought back. It is turned on and off above the tabs (see SelectionBar).
 */
export function FarmingPanel({ farming }: { farming: AccountFarming }) {
  const { t } = useI18n();
  const { status } = farming;
  return (
    <div className="space-y-3 rounded-md border border-line p-3">
      <div className="flex items-center gap-1">
        <h4 className="text-sm font-semibold">{t('farm.title')}</h4>
        <InfoTip topic={t('farm.title')}>{t('farm.window')}</InfoTip>
      </div>
      {status.lastCycle && <LastCycle cycle={status.lastCycle} />}
      <Attempts attempts={farming.recent} />
    </div>
  );
}

function LastCycle({ cycle }: { cycle: FarmCycleSummary }) {
  const i18n = useI18n();
  const { t } = i18n;
  const time = i18n.formatTime(cycle.endedAt);
  let text;
  if (cycle.outcome === 'completed') {
    text =
      cycle.mode === 'live'
        ? t('farm.lastLive', { time, sent: cycle.sent, skipped: cycle.skipped })
        : t('farm.lastDry', { time, tried: cycle.tried, skipped: cycle.skipped });
  } else {
    text = t(cycle.outcome === 'failed' ? 'farm.lastFailed' : 'farm.lastStopped', { time });
  }
  return <p className="text-xs text-ink-2">{text}</p>;
}

function Attempts({ attempts }: { attempts: Attempt[] }) {
  const i18n = useI18n();
  const { t } = i18n;
  const order = unitOrder(null);
  return (
    <div className="space-y-2">
      <h5 className="text-sm font-medium">{t('farm.recent')}</h5>
      {attempts.length === 0 ? (
        <p className="text-sm text-ink-2">{t('farm.noRecent')}</p>
      ) : (
        <div className="max-h-80 overflow-auto rounded-md border border-line">
          <table className="w-full min-w-[34rem] text-left text-sm">
            <caption className="sr-only">{t('farm.recentLabel')}</caption>
            <thead className="sticky top-0 bg-surface text-xs text-ink-2">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium whitespace-nowrap">
                  {t('farm.when')}
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  {t('plan.village')}
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  {t('plan.units')}
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  {t('farm.result')}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {attempts.map((attempt) => (
                <tr key={attempt.id} className="align-top">
                  <td className="px-3 py-1.5 whitespace-nowrap tabular-nums">
                    {i18n.formatDateTime(attempt.at)}
                  </td>
                  <td className="px-3 py-1.5">{villageText(attempt.attack.village, t)}</td>
                  <td className="px-3 py-1.5">
                    <Units units={attempt.attack.units} order={order} />
                  </td>
                  <td className="px-3 py-1.5">
                    <AttemptResult attempt={attempt} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function AttemptResult({ attempt }: { attempt: Attempt }) {
  const i18n = useI18n();
  const { t } = i18n;
  const reason = attempt.reason ? i18n.message(attempt.reason) : '';
  const expected = attempt.attack.expected;
  const loot = <ResourceTotal>{i18n.formatNumber(expected)}</ResourceTotal>;
  const scouting = attempt.attack.kind === 'scout';
  switch (attempt.outcome) {
    case 'sent':
      return (
        <>
          {t('farm.outcome.sent')}:{' '}
          {scouting
            ? t(attempt.report ? 'farm.scoutBack' : 'farm.scoutOnTheWay')
            : attempt.report
              ? rich(
                  (marks) =>
                    t('farm.brought', {
                      capacity: attempt.report?.capacity ?? 0,
                      expected,
                      ...marks,
                    }),
                  {
                    carried: (
                      <ResourceTotal>{i18n.formatNumber(attempt.report.carried)}</ResourceTotal>
                    ),
                  },
                )
              : rich((marks) => t('farm.onTheWay', marks), { expected: loot })}
        </>
      );
    case 'dry':
      return (
        <>
          {t('farm.outcome.dry')}:{' '}
          {scouting
            ? t('farm.scout')
            : rich((marks) => t('farm.expectedOnly', marks), { expected: loot })}
        </>
      );
    case 'skipped':
      return <>{t('farm.outcome.skipped', { reason })}</>;
    case 'failed':
      return <span className="text-critical-ink">{t('farm.outcome.failed', { reason })}</span>;
  }
}
