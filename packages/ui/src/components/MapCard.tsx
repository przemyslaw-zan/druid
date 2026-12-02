import type { MapStatus, World } from '@druid/shared';
import { useQuery } from '@tanstack/react-query';
import { api, errorText } from '../api';
import { useI18n } from '../i18n';
import { ToneIcon } from './icons';
import { MapView } from './MapView';
import { Card } from './ui';

/**
 * The map of the world chosen above the tabs, mirrored by the server, with its status. A
 * village clicked on it opens in the village tab.
 */
export function MapCard({
  world,
  selected,
  onOpenVillage,
}: {
  /** The world chosen above the tabs; null without an account. */
  world: World | null;
  /** The village open in the village tab, ringed on its world's map. */
  selected: { world: string; id: number } | null;
  onOpenVillage: (world: string, id: number) => void;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  const map = useQuery({ queryKey: ['map'], queryFn: api.getMap, refetchInterval: 60_000 });

  let content;
  if (!world) {
    content = <p className="text-sm text-ink-2">{t('map.noWorlds')}</p>;
  } else if (map.isPending) {
    content = <p className="text-sm text-ink-2">{t('map.loading')}</p>;
  } else if (map.isError) {
    content = (
      <p role="alert" className="text-sm text-critical-ink">
        {errorText(map.error, i18n)}
      </p>
    );
  } else {
    // A world just added has no copy of its map yet, until the first download starts.
    const status: MapStatus = map.data.find((candidate) => candidate.world === world.id) ?? {
      world: world.id,
      villages: 0,
      barbarianVillages: 0,
      players: 0,
      mapTime: null,
      lastChanges: null,
      checkedAt: null,
      nextCheckAt: null,
    };
    content = (
      <div className="space-y-4">
        <WorldStatus status={status} name={world.name} />
        {status.mapTime && (
          <MapView
            key={status.world}
            world={status.world}
            mapTime={status.mapTime}
            selectedId={selected?.world === status.world ? selected.id : null}
            onOpenVillage={(id) => onOpenVillage(status.world, id)}
          />
        )}
      </div>
    );
  }

  return (
    <Card title={t('map.title')} description={t('map.description')}>
      {content}
    </Card>
  );
}

function WorldStatus({ status, name }: { status: MapStatus; name: string }) {
  const i18n = useI18n();
  const { t } = i18n;
  return (
    <div className="space-y-1 text-sm">
      <h3 className="font-medium">{name}</h3>
      {status.mapTime === null ? (
        !status.error && (
          <p role="status" className="flex items-center gap-2 text-ink-2">
            <ToneIcon tone="running" />
            {t('map.pending')}
          </p>
        )
      ) : (
        <p className="text-ink-2">
          {t('map.mapTime', { time: i18n.formatDateTime(status.mapTime) })} ·{' '}
          {t('map.counts', {
            villages: status.villages,
            barbarian: status.barbarianVillages,
            players: status.players,
          })}
          {status.lastChanges !== null && (
            <> · {t('map.lastChanges', { count: status.lastChanges })}</>
          )}
          {status.nextCheckAt && (
            <> · {t('map.nextCheck', { time: i18n.formatTime(status.nextCheckAt) })}</>
          )}
        </p>
      )}
      {status.error && (
        <p role="alert" className="flex items-start gap-2 text-critical-ink">
          <ToneIcon tone="critical" className="mt-0.5" />
          {i18n.message(status.error)}
        </p>
      )}
    </div>
  );
}
