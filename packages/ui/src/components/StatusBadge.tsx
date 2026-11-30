import type { RunStatus } from '@druid/shared';
import { useI18n } from '../i18n';
import { describeStatus, type StatusView } from '../lib/status';
import { ToneIcon } from './icons';

export function StatusBadge({
  status,
  connected,
}: {
  status: RunStatus | null;
  connected: boolean;
}) {
  const i18n = useI18n();
  const view: StatusView = connected
    ? describeStatus(status, i18n)
    : {
        label: i18n.t('connection.lost'),
        detail: i18n.t('connection.reconnecting'),
        tone: 'warning',
      };

  return (
    <div
      role="status"
      className="flex min-w-0 items-center gap-2 rounded-full border border-line bg-surface px-3 py-1 text-sm"
    >
      <ToneIcon tone={view.tone} />
      <span className="font-medium">{view.label}</span>
      {view.detail && <span className="truncate text-ink-2">{view.detail}</span>}
    </div>
  );
}
