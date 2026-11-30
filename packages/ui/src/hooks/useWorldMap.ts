import type { MapVillage } from '@druid/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { api } from '../api';
import { useI18n } from '../i18n';
import { loadWorld, ownerLabel, villageKind, type VillageKind } from '../lib/map';

/**
 * A world's map with the accounts' own villages and players: what the map and the village
 * tab draw on. The queries are shared, so the second to ask gets them from the cache.
 */
export function useWorldMap(world: string, mapTime: string) {
  const { t } = useI18n();
  const accounts = useQuery({
    queryKey: ['map', world, 'accounts'],
    queryFn: () => api.getMapAccounts(world),
  });
  const villages = useQuery({
    queryKey: ['map', world, 'villages', mapTime],
    queryFn: () => api.getWorldMap(world),
    select: loadWorld,
    placeholderData: keepPreviousData,
  });

  const ownVillages = useMemo(
    () => (accounts.data ?? []).flatMap((account) => account.villages),
    [accounts.data],
  );
  const ownPlayers = useMemo(
    () =>
      new Set(
        (accounts.data ?? []).flatMap((account) => (account.player ? [account.player.id] : [])),
      ),
    [accounts.data],
  );
  const loaded = villages.data;

  const ownerOf = (village: MapVillage) =>
    loaded
      ? ownerLabel(village, loaded, t('map.noOwner'), (player, tribe) =>
          t('map.playerWithTribe', { player, tribe }),
        )
      : '';
  const kindOf = (village: MapVillage): VillageKind => villageKind(village, ownPlayers);

  return { accounts, villages, loaded, ownVillages, ownPlayers, ownerOf, kindOf };
}
