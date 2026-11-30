import type { Account, RunStatus } from '@druid/shared';
import { useQuery } from '@tanstack/react-query';
import { api, errorText } from '../api';
import { useRun } from '../hooks/useRun';
import { useI18n } from '../i18n';
import { ToneIcon } from './icons';
import { InfoTip } from './InfoTip';
import { RunResult } from './RunResult';
import { Button, Card } from './ui';

export function AccountsCard({ status }: { status: RunStatus | null }) {
  const { t } = useI18n();
  return (
    <Card title={t('accounts.title')} description={t('accounts.description')}>
      <div className="space-y-5">
        <AccountList />
        <AddAccount status={status} />
      </div>
    </Card>
  );
}

function AccountList() {
  const i18n = useI18n();
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: api.getAccounts });

  if (accounts.isPending) {
    return <p className="text-sm text-ink-2">{i18n.t('accounts.loading')}</p>;
  }
  if (accounts.isError) {
    return (
      <p role="alert" className="text-sm text-critical-ink">
        {errorText(accounts.error, i18n)}
      </p>
    );
  }
  if (accounts.data.length === 0) {
    return <p className="text-sm text-ink-2">{i18n.t('accounts.empty')}</p>;
  }
  return (
    <ul className="divide-y divide-line">
      {accounts.data.map((account) => (
        <AccountItem key={account.username} account={account} />
      ))}
    </ul>
  );
}

function AccountItem({ account }: { account: Account }) {
  const { t, formatDateTime } = useI18n();
  return (
    <li className="space-y-1.5 py-3 first:pt-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="font-medium break-all">{account.username}</span>
        <span className="text-xs text-ink-2">
          {t('accounts.addedAt', { date: formatDateTime(account.addedAt) })}
        </span>
      </div>
      {account.worlds.length > 0 ? (
        <ul aria-label={t('accounts.worlds')} className="flex flex-wrap gap-1.5">
          {account.worlds.map((world) => (
            <li
              key={world.id}
              className="rounded-full border border-line-strong px-2 py-0.5 text-xs"
            >
              {world.name}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-ink-2">{t('accounts.noWorlds')}</p>
      )}
    </li>
  );
}

/**
 * Adding an account starts a run: a browser window opens on plemiona.pl, the player logs
 * in there, and Druid saves the account. This follows that run through `status`.
 */
function AddAccount({ status }: { status: RunStatus | null }) {
  const i18n = useI18n();
  const { t } = i18n;
  const add = useRun(api.addAccount, status);

  return (
    <div className="space-y-3 border-t border-line pt-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1">
          <Button variant="primary" disabled={add.waiting || add.busy} onClick={add.start}>
            {t('accounts.submit')}
          </Button>
          <InfoTip topic={t('accounts.submit')}>{t('accounts.addHint')}</InfoTip>
        </div>
        {add.waiting && (
          <span role="status" className="flex items-center gap-2 text-sm">
            <ToneIcon tone="running" />
            {t('accounts.waiting')}
          </span>
        )}
      </div>
      {add.busy && <p className="text-xs text-ink-2">{t('accounts.busy')}</p>}
      <RunResult
        finished={add.finished}
        completed={t('accounts.added')}
        stopped={t('accounts.stopped')}
        failed={t('accounts.failed')}
      />
      {add.error && (
        <p role="alert" className="text-sm text-critical-ink">
          {errorText(add.error, i18n)}
        </p>
      )}
    </div>
  );
}
