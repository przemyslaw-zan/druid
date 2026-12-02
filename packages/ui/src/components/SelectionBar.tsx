import {
  accountKey,
  type Account,
  type AccountInWorld,
  type FarmMode,
  type FarmStatus,
  type Selection,
} from '@druid/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId } from 'react';
import { api, errorText } from '../api';
import { useI18n } from '../i18n';
import { cx } from '../lib/cx';
import { ToneIcon } from './icons';
import { InfoTip } from './InfoTip';

/**
 * Above the tabs: the account and the world every tab shows, and the switch that turns
 * farming on or off for them. Farming is off whenever Druid starts.
 */
export function SelectionBar({
  accounts,
  current,
  onSelect,
  saveFailed,
}: {
  accounts: Account[];
  current: AccountInWorld;
  onSelect: (selection: Selection) => void;
  saveFailed: boolean;
}) {
  const { t } = useI18n();
  const { account, world } = current;
  const playing = accounts.filter((candidate) => candidate.worlds.length > 0);
  // Another account stays in the same world if it plays it too.
  const chooseAccount = (username: string) => {
    const next = playing.find((candidate) => candidate.username === username);
    const nextWorld =
      next?.worlds.find((candidate) => candidate.id === world.id) ?? next?.worlds[0];
    if (next && nextWorld) onSelect({ username: next.username, world: nextWorld.id });
  };

  return (
    <section
      aria-label={t('selection.label')}
      className="flex flex-wrap items-center gap-x-5 gap-y-2 pb-2"
    >
      <Choice
        label={t('selection.account')}
        value={account.username}
        options={playing.map((candidate) => ({
          value: candidate.username,
          label: candidate.username,
        }))}
        onChange={chooseAccount}
      />
      <Choice
        label={t('selection.world')}
        value={world.id}
        options={account.worlds.map((candidate) => ({
          value: candidate.id,
          label: candidate.name,
        }))}
        onChange={(id) => onSelect({ username: account.username, world: id })}
      />
      <FarmSwitch key={`${world.id}/${accountKey(account.username)}`} current={current} />
      {saveFailed && (
        <p role="alert" className="text-xs text-critical-ink">
          {t('selection.saveFailed')}
        </p>
      )}
    </section>
  );
}

function Choice({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="text-ink-2">{label}</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={cx(
          'h-8 max-w-48 rounded-md border border-line-strong bg-surface px-2 text-sm',
          'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus',
        )}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Farming on (Druid sends attacks itself) or off, for the account in the world. */
function FarmSwitch({ current }: { current: AccountInWorld }) {
  const i18n = useI18n();
  const { t } = i18n;
  const labelId = useId();
  const queryClient = useQueryClient();
  const world = current.world.id;
  const username = current.account.username;
  // The same as the farming tab's, which shows the loop's last attacks.
  const farming = useQuery({
    queryKey: ['game', world, 'farming'],
    queryFn: () => api.getFarming(world),
    refetchInterval: 15_000,
  });
  const change = useMutation({
    mutationFn: (mode: FarmMode) => api.setFarmMode(world, username, mode),
    onSuccess: (answer) => queryClient.setQueryData(['game', world, 'farming'], answer),
  });
  const status = farming.data?.accounts.find(
    (candidate) => accountKey(candidate.username) === accountKey(username),
  )?.status;
  const on = status !== undefined && status.mode !== 'off';

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
      <span id={labelId} className="text-ink-2">
        {t('selection.farming')}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-labelledby={labelId}
        disabled={!status || change.isPending}
        onClick={() => change.mutate(on ? 'off' : 'live')}
        className={cx(
          'inline-flex h-8 items-center gap-2 rounded-full pr-3 pl-1.5 text-sm font-medium transition-colors',
          'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
          'disabled:cursor-not-allowed disabled:opacity-50',
          on
            ? 'bg-accent text-white hover:enabled:bg-accent-hover'
            : 'border border-line-strong bg-surface text-ink hover:enabled:bg-ink/5',
        )}
      >
        <span
          aria-hidden="true"
          className={cx('relative h-5 w-9 rounded-full', on ? 'bg-white/35' : 'bg-ink/15')}
        >
          <span
            className={cx(
              'absolute top-0.5 size-4 rounded-full transition-[left]',
              on ? 'left-4.5 bg-white' : 'left-0.5 bg-ink-2',
            )}
          />
        </span>
        {t(on ? 'selection.on' : 'selection.off')}
      </button>
      <InfoTip topic={t('selection.farming')}>{t('selection.hint')}</InfoTip>
      {status && <LoopStatus status={status} />}
      {change.isError && (
        <p role="alert" className="text-xs text-critical-ink">
          {t('selection.switchFailed')} {errorText(change.error, i18n)}
        </p>
      )}
    </div>
  );
}

/** What the loop does now: when it looks at the game next, or why it turned itself off. */
function LoopStatus({ status }: { status: FarmStatus }) {
  const i18n = useI18n();
  const { t } = i18n;
  if (status.state === 'running') {
    return (
      <p role="status" className="flex items-center gap-2 text-xs">
        <ToneIcon tone="running" />
        {t('farm.running')}
      </p>
    );
  }
  if (status.state === 'off') {
    return status.error ? (
      <p role="alert" className="text-xs text-critical-ink">
        {t('farm.error', { error: i18n.message(status.error) })}
      </p>
    ) : null;
  }
  return (
    <p className="text-xs text-ink-2">
      {status.nextAt && status.nextReason
        ? t('farm.next', {
            time: i18n.formatTime(status.nextAt),
            reason: i18n.message(status.nextReason),
          })
        : t('farm.soon')}
    </p>
  );
}
