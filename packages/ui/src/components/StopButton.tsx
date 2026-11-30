import type { RunStatus } from '@druid/shared';
import { useMutation } from '@tanstack/react-query';
import { api, errorText } from '../api';
import { useI18n } from '../i18n';
import { Button } from './ui';

/** Stops the task in progress: in the header, so it is at hand whichever tab is open. */
export function StopButton({ status }: { status: RunStatus | null }) {
  const i18n = useI18n();
  const { t } = i18n;
  const stop = useMutation({ mutationFn: api.stopRun });
  const state = status?.state ?? 'idle';

  return (
    <>
      {state !== 'idle' && (
        <Button
          size="small"
          onClick={() => stop.mutate()}
          disabled={state !== 'running' || stop.isPending}
        >
          {state === 'stopping' ? t('activity.stopping') : t('activity.stop')}
        </Button>
      )}
      {stop.isError && (
        <p role="alert" className="basis-full text-sm text-critical-ink">
          {t('activity.stopFailed')} {errorText(stop.error, i18n)}
        </p>
      )}
    </>
  );
}
