import type { RunEvent } from '@druid/shared';
import { useI18n } from '../i18n';

type ScreenshotEvent = Extract<RunEvent, { type: 'screenshot' }>;

/** What the automated browser showed at the end of the most recent task. */
export function LatestScreenshot({ events }: { events: RunEvent[] }) {
  const { t, formatTime } = useI18n();
  const latest = events.findLast((event): event is ScreenshotEvent => event.type === 'screenshot');

  if (!latest) {
    return (
      <div className="grid aspect-video place-items-center rounded-lg border border-line bg-ink/[0.03] p-4 text-center text-sm text-ink-2">
        {t('activity.screenshotEmpty')}
      </div>
    );
  }

  return (
    <figure className="space-y-2">
      <img
        src={latest.url}
        alt={t('activity.screenshotAlt')}
        className="aspect-video w-full rounded-lg border border-line object-cover object-top"
      />
      <figcaption className="text-xs text-ink-2">
        {t('activity.screenshotCaption', { time: formatTime(latest.ts) })}
      </figcaption>
    </figure>
  );
}
