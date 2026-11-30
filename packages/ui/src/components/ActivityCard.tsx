import type { LiveRun } from '../hooks/useLiveRun';
import { useI18n } from '../i18n';
import { EventLog } from './EventLog';
import { LatestScreenshot } from './LatestScreenshot';
import { Card } from './ui';

/** What Druid is doing right now; the Stop button is in the header. */
export function ActivityCard({ live }: { live: LiveRun }) {
  const { t } = useI18n();
  return (
    <Card title={t('activity.title')} description={t('activity.description')}>
      <div className="grid gap-4 xl:grid-cols-2">
        <EventLog events={live.events} />
        <LatestScreenshot events={live.events} />
      </div>
    </Card>
  );
}
