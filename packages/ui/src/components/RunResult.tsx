import type { FinishedRun } from '../hooks/useRun';
import { useI18n } from '../i18n';
import { ToneIcon } from './icons';

/** How a run the user started ended, with the error when it failed. */
export function RunResult({
  finished,
  completed,
  stopped,
  failed,
}: {
  finished: FinishedRun | null;
  completed: string;
  stopped: string;
  failed: string;
}) {
  const i18n = useI18n();
  if (finished?.outcome === 'completed') {
    return (
      <p role="status" className="flex items-start gap-2 text-sm">
        <ToneIcon tone="good" className="mt-0.5" />
        {completed}
      </p>
    );
  }
  if (finished?.outcome === 'stopped') {
    return (
      <p role="status" className="flex items-start gap-2 text-sm">
        <ToneIcon tone="neutral" className="mt-0.5" />
        {stopped}
      </p>
    );
  }
  if (finished?.outcome === 'failed') {
    return (
      <div role="alert" className="flex items-start gap-2 text-sm">
        <ToneIcon tone="critical" className="mt-0.5" />
        <p>
          <span className="font-medium">{failed}</span>
          {finished.error && (
            <span className="block text-critical-ink">{i18n.message(finished.error)}</span>
          )}
        </p>
      </div>
    );
  }
  return null;
}
