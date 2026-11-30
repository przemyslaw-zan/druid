import { useQuery } from '@tanstack/react-query';
import { api, errorText } from '../api';
import { useWorldMap } from '../hooks/useWorldMap';
import { useI18n } from '../i18n';
import { KIND_COLORS, type Point } from '../lib/map';
import { Button, Card } from './ui';
import { VillagePanel } from './VillagePanel';

/** A village of a world's map, as the address names it (#village/pl236/1971). */
export interface OpenVillage {
  world: string;
  id: number;
}

/**
 * The village last opened on the map, in a tab of its own, so the map stays as it was
 * left: whose it is, its points over time, the estimate and the reports of attacks on it.
 */
export function VillageCard({
  village,
  onShowOnMap,
  onOpenMap,
}: {
  village: OpenVillage | null;
  /** Back to the map, with this square in the middle. */
  onShowOnMap: (world: string, point: Point) => void;
  onOpenMap: () => void;
}) {
  const { t } = useI18n();
  return (
    <Card title={t('village.title')} description={t('village.description')}>
      {village ? (
        <MappedVillage
          key={`${village.world}/${village.id}`}
          {...village}
          onShowOnMap={onShowOnMap}
        />
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-ink-2">{t('village.none')}</p>
          <Button onClick={onOpenMap}>{t('village.toMap')}</Button>
        </div>
      )}
    </Card>
  );
}

/** The world's map is needed first: for the owner's name, the village's colour, the home. */
function MappedVillage({
  world,
  id,
  onShowOnMap,
}: OpenVillage & { onShowOnMap: (world: string, point: Point) => void }) {
  const i18n = useI18n();
  const { t } = i18n;
  const map = useQuery({ queryKey: ['map'], queryFn: api.getMap });

  if (map.isPending) return <p className="text-sm text-ink-2">{t('map.loading')}</p>;
  if (map.isError) {
    return (
      <p role="alert" className="text-sm text-critical-ink">
        {errorText(map.error, i18n)}
      </p>
    );
  }
  const mapTime = map.data.find((status) => status.world === world)?.mapTime;
  if (!mapTime) return <p className="text-sm text-ink-2">{t('village.noMap')}</p>;
  return <VillageOnMap world={world} id={id} mapTime={mapTime} onShowOnMap={onShowOnMap} />;
}

function VillageOnMap({
  world,
  id,
  mapTime,
  onShowOnMap,
}: OpenVillage & { mapTime: string; onShowOnMap: (world: string, point: Point) => void }) {
  const i18n = useI18n();
  const { t } = i18n;
  const map = useWorldMap(world, mapTime);

  if (map.villages.isPending || map.accounts.isPending) {
    return <p className="text-sm text-ink-2">{t('map.loadingVillages')}</p>;
  }
  if (map.villages.isError || !map.loaded) {
    return (
      <p role="alert" className="text-sm text-critical-ink">
        {errorText(map.villages.error, i18n)}
      </p>
    );
  }
  const village = map.loaded.villages.find((candidate) => candidate.id === id);
  if (!village) return <p className="text-sm text-ink-2">{t('village.notOnMap')}</p>;
  return (
    <VillagePanel
      world={world}
      villageId={id}
      mapTime={mapTime}
      home={map.ownVillages[0]}
      color={KIND_COLORS[map.kindOf(village)]}
      ownerName={map.ownerOf(village)}
      onShowOnMap={() => onShowOnMap(world, village)}
    />
  );
}
