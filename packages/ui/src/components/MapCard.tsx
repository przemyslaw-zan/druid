import type { MapStatus } from '@druid/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, errorText } from '../api';
import { useI18n } from '../i18n';
import { mapMemory } from '../lib/map-memory';
import { ToneIcon } from './icons';
import { MapView } from './MapView';
import { Card } from './ui';
import { WorldTabs } from './WorldTabs';

/**
 * The map of each world the accounts play, mirrored by the server, with its status. A
 * village clicked on it opens in the village tab.
 */
export function MapCard({
  selected,
  onOpenVillage,
}: {
  /** The village open in the village tab, ringed on its world's map. */
  selected: { world: string; id: number } | null;
  onOpenVillage: (world: string, id: number) => void;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  const map = useQuery({ queryKey: ['map'], queryFn: api.getMap, refetchInterval: 60_000 });
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: api.getAccounts });
  const worldNames = new Map(
    (accounts.data ?? []).flatMap((account) => account.worlds.map((w) => [w.id, w.name])),
  );
  // The world shown last, as the map was left.
  const [chosen, setChosen] = useState<string | null>(() => mapMemory.world());

  let content;
  if (map.isPending) {
    content = <p className="text-sm text-ink-2">{t('map.loading')}</p>;
  } else if (map.isError) {
    content = (
      <p role="alert" className="text-sm text-critical-ink">
        {errorText(map.error, i18n)}
      </p>
    );
  } else if (map.data.length === 0) {
    content = <p className="text-sm text-ink-2">{t('map.noWorlds')}</p>;
  } else {
    const status = map.data.find((world) => world.world === chosen) ?? map.data[0];
    const nameOf = (world: string) => worldNames.get(world) ?? world;
    content = status && (
      <div className="space-y-4">
        <WorldTabs
          worlds={map.data.map((world) => ({ id: world.world, name: nameOf(world.world) }))}
          current={status.world}
          onChoose={(world) => {
            mapMemory.showWorld(world);
            setChosen(world);
          }}
        />
        <WorldStatus status={status} name={nameOf(status.world)} />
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
