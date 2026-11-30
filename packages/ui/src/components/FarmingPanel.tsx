import {
  FARM_MODES,
  type Attempt,
  type FarmCycleSummary,
  type Farming,
  type FarmMode,
  type FarmStatus,
  type World,
} from '@druid/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, errorText } from '../api';
import { useI18n } from '../i18n';
import { unitOrder, villageText } from '../lib/game';
import { Units } from './UnitIcon';
import { InfoTip } from './InfoTip';
import { rich } from '../lib/rich';
import { ResourceTotal } from './ResourceIcon';
import { ToneIcon } from './icons';
import { Button } from './ui';

type AccountFarming = Farming['accounts'][number];

/**
 * The account's farming loop: off, a dry run, or sending; when it looks at the game next
 * and why; and its latest attacks with what they brought back.
 */
export function FarmingPanel({ world, farming }: { world: World; farming: AccountFarming }) {
  const i18n = useI18n();
  const { t } = i18n;
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const change = useMutation({
    mutationFn: (mode: FarmMode) => api.setFarmMode(world.id, farming.username, mode),
    onSuccess: (answer) => queryClient.setQueryData(['game', world.id, 'farming'], answer),
  });
  const pause = useMutation({
    mutationFn: (paused: boolean) => api.setFarmPaused(world.id, farming.username, paused),
    onSuccess: (answer) => queryClient.setQueryData(['game', world.id, 'farming'], answer),
  });
  const { status } = farming;
  const choose = (mode: FarmMode) => {
    // Sending is what the user has to mean: it is asked for once more.
    if (mode === 'live' && status.mode !== 'live') {
      setConfirming(true);
      return;
    }
    setConfirming(false);
    change.mutate(mode);
  };

  return (
    <div className="space-y-3 rounded-md border border-line p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <h4 className="text-sm font-semibold">{t('farm.title')}</h4>
          <InfoTip topic={t('farm.title')}>{t('farm.modeHint')}</InfoTip>
        </div>
        <div role="group" aria-label={t('farm.mode')} className="flex gap-1">
          {FARM_MODES.map((mode) => (
            <Button
              key={mode}
              size="small"
              aria-pressed={mode === status.mode}
              variant={mode === status.mode ? 'primary' : 'secondary'}
              disabled={change.isPending}
              onClick={() => choose(mode)}
            >
              {t(`farm.modes.${mode}`)}
            </Button>
          ))}
        </div>
      </div>
      {status.mode !== 'off' && (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            size="small"
            disabled={pause.isPending}
            onClick={() => pause.mutate(!status.paused)}
          >
            {t(status.paused ? 'farm.resume' : 'farm.pause')}
          </Button>
          <InfoTip topic={t(status.paused ? 'farm.resume' : 'farm.pause')}>
            <span className="block">{t('farm.pauseHint')}</span>
            <span className="block">{t('farm.window')}</span>
          </InfoTip>
        </div>
      )}
      {confirming && (
        <div role="alertdialog" aria-label={t('farm.confirm')} className="space-y-2 text-sm">
          <p>{t('farm.confirmLive', { username: farming.username, world: world.name })}</p>
          <div className="flex gap-2">
            <Button
              variant="primary"
              size="small"
              onClick={() => {
                setConfirming(false);
                change.mutate('live');
              }}
            >
              {t('farm.confirm')}
            </Button>
            <Button size="small" onClick={() => setConfirming(false)}>
              {t('farm.cancel')}
            </Button>
          </div>
        </div>
      )}
      {(change.isError || pause.isError) && (
        <p role="alert" className="text-sm text-critical-ink">
          {t('farm.saveFailed')} {errorText(change.error ?? pause.error, i18n)}
        </p>
      )}
      <LoopStatus status={status} />
      {status.lastCycle && <LastCycle cycle={status.lastCycle} />}
      <Attempts attempts={farming.recent} />
    </div>
  );
}

function LoopStatus({ status }: { status: FarmStatus }) {
  const i18n = useI18n();
  const { t } = i18n;
  if (status.state === 'running') {
    return (
      <p role="status" className="flex items-center gap-2 text-sm">
        <ToneIcon tone="running" />
        {t(status.paused ? 'farm.pausing' : 'farm.running')}
      </p>
    );
  }
  if (status.state === 'paused') return <p className="text-sm">{t('farm.paused')}</p>;
  if (status.mode === 'off') {
    return status.error ? (
      <p role="alert" className="text-sm text-critical-ink">
        {t('farm.error', { error: i18n.message(status.error) })}
      </p>
    ) : (
      <p className="text-sm text-ink-2">{t('farm.off')}</p>
    );
  }
  return (
    <p className="text-sm">
      {status.nextAt && status.nextReason
        ? t('farm.next', {
            time: i18n.formatTime(status.nextAt),
            reason: i18n.message(status.nextReason),
          })
        : t('farm.soon')}
    </p>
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
