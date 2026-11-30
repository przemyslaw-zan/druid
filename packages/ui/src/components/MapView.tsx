import type { Command, GameVillage, MapVillage } from '@druid/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { api, errorText } from '../api';
import { useI18n } from '../i18n';
import {
  distance,
  KIND_COLORS,
  loadWorld,
  ownerLabel,
  parseCoordinates,
  VILLAGE_KINDS,
  villageKind,
  villagesIn,
  type Bounds,
  type Point,
  type VillageKind,
} from '../lib/map';
import { MOVEMENT_KINDS, NO_TROOPS, type MovementKind, type Troops } from '../lib/movements';
import { MapCanvas, type MapCanvasHandle } from './MapCanvas';
import { Button, TextField } from './ui';
import { VillagePanel } from './VillagePanel';

/** Where the map starts when no account has a village in the world yet. */
const WORLD_CENTRE: Point = { x: 500, y: 500 };
/** The list shows at most this many villages, nearest first. */
const LIST_LIMIT = 200;
const ZOOM_STEP = 1.5;

/** The world's map: dragged and zoomed on a canvas, or read as a list. */
export function MapView({ world, mapTime }: { world: string; mapTime: string }) {
  const i18n = useI18n();
  const { t } = i18n;
  const hintId = useId();
  const canvas = useRef<MapCanvasHandle>(null);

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
  // The accounts' troop movements, as read in the game; what Druid sent expects some loot.
  const game = useQuery({ queryKey: ['game', world], queryFn: () => api.getGame(world) });
  const farming = useQuery({
    queryKey: ['game', world, 'farming'],
    queryFn: () => api.getFarming(world),
  });
  const troops = useMemo((): Troops => {
    if (!game.data) return NO_TROOPS;
    const villagesById = new Map<number, GameVillage>();
    const commands: Command[] = [];
    for (const account of game.data.accounts) {
      for (const own of account.villages) villagesById.set(own.village.id, own.village);
      commands.push(...account.commands);
    }
    const expected = new Map<number, number>();
    for (const attempt of farming.data?.accounts.flatMap((account) => account.recent) ?? []) {
      if (attempt.commandId !== null) expected.set(attempt.commandId, attempt.attack.expected);
    }
    return { commands, villages: villagesById, config: game.data.config, expected };
  }, [game.data, farming.data]);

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
  const kinds = useMemo(
    () => (loaded ? loaded.villages.map((village) => villageKind(village, ownPlayers)) : []),
    [loaded, ownPlayers],
  );

  const [homeId, setHomeId] = useState<number | null>(null);
  const home = ownVillages.find((village) => village.id === homeId) ?? ownVillages[0];
  const [inView, setInView] = useState<{ bounds: Bounds; centre: Point } | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [asList, setAsList] = useState(false);
  const [typed, setTyped] = useState('');
  const [typedError, setTypedError] = useState(false);

  if (villages.isPending || accounts.isPending) {
    return <p className="text-sm text-ink-2">{t('map.loadingVillages')}</p>;
  }
  if (villages.isError || !loaded) {
    return (
      <p role="alert" className="text-sm text-critical-ink">
        {errorText(villages.error, i18n)}
      </p>
    );
  }

  const ownerOf = (village: MapVillage) =>
    ownerLabel(village, loaded, t('map.noOwner'), (player, tribe) =>
      t('map.playerWithTribe', { player, tribe }),
    );
  const kindOf = (village: MapVillage): VillageKind => villageKind(village, ownPlayers);
  const selected = loaded.villages.find((village) => village.id === selectedId);

  const goTo = (event: FormEvent) => {
    event.preventDefault();
    const point = parseCoordinates(typed);
    setTypedError(!point);
    if (point) canvas.current?.centreOn(point);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <form onSubmit={goTo} noValidate className="flex items-end gap-2">
          <div className="w-36">
            <TextField
              label={t('map.coordinates')}
              placeholder={t('map.coordinatesHint')}
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              error={typedError ? t('map.coordinatesInvalid') : undefined}
              inputMode="numeric"
            />
          </div>
          <Button type="submit" className={typedError ? 'mb-5' : undefined}>
            {t('map.goTo')}
          </Button>
        </form>
        {home && <Button onClick={() => canvas.current?.centreOn(home)}>{t('map.home')}</Button>}
        {ownVillages.length > 1 && (
          <label className="flex items-center gap-2 text-sm">
            <span className="text-ink-2">{t('map.homeVillage')}</span>
            <select
              value={home?.id}
              onChange={(event) => {
                const chosen = ownVillages.find((v) => v.id === Number(event.target.value));
                setHomeId(chosen?.id ?? null);
                if (chosen) canvas.current?.centreOn(chosen);
              }}
              className="h-9 rounded-md border border-line-strong bg-surface px-2 text-sm"
            >
              {ownVillages.map((village) => (
                <option key={village.id} value={village.id}>
                  {village.name} (
                  {t('map.coordinatesText', { x: String(village.x), y: String(village.y) })})
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="ml-auto flex items-center gap-1">
          {!asList && (
            <>
              <Button
                size="icon"
                aria-label={t('map.zoomIn')}
                title={t('map.zoomIn')}
                onClick={() => canvas.current?.zoomBy(ZOOM_STEP)}
              >
                <ZoomIcon plus />
              </Button>
              <Button
                size="icon"
                aria-label={t('map.zoomOut')}
                title={t('map.zoomOut')}
                onClick={() => canvas.current?.zoomBy(1 / ZOOM_STEP)}
              >
                <ZoomIcon />
              </Button>
            </>
          )}
          <Button aria-pressed={asList} onClick={() => setAsList(!asList)} className="ml-1">
            {asList ? t('map.showMap') : t('map.showList')}
          </Button>
        </div>
      </div>

      <Legend movements={troops.commands.length > 0} />

      {/* Kept while the list is shown, so the map is where it was left. */}
      <div className={asList ? 'hidden' : 'space-y-2'}>
        <MapCanvas
          ref={canvas}
          world={loaded}
          kinds={kinds}
          troops={troops}
          home={home}
          start={home ?? WORLD_CENTRE}
          selectedId={selectedId}
          ownerOf={ownerOf}
          hintId={hintId}
          onSelect={setSelectedId}
          onMove={(bounds, centre) => setInView({ bounds, centre })}
        />
        <p id={hintId} className="text-xs text-ink-2">
          {t('map.dragHint')}
        </p>
      </div>
      {asList && inView && (
        <VillageList
          villages={villagesIn(loaded.villages, inView.bounds)}
          from={home ?? inView.centre}
          kindOf={kindOf}
          ownerOf={ownerOf}
          onSelect={setSelectedId}
        />
      )}

      {selected && (
        <VillagePanel
          key={selected.id}
          world={world}
          villageId={selected.id}
          mapTime={mapTime}
          home={home}
          color={KIND_COLORS[kindOf(selected)]}
          ownerName={ownerOf(selected)}
          onClose={() => setSelectedId(null)}
        />
      )}
    </div>
  );
}

function Legend({ movements }: { movements: boolean }) {
  const { t } = useI18n();
  return (
    <ul aria-label={t('map.legend')} className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-2">
      {VILLAGE_KINDS.map((kind) => (
        <li key={kind} className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="size-3 rounded-[3px]"
            style={{ background: KIND_COLORS[kind] }}
          />
          {t(`map.${kind}`)}
        </li>
      ))}
      {movements &&
        MOVEMENT_KINDS.map((kind) => (
          <li key={kind} className="flex items-center gap-1.5">
            <MovementIcon kind={kind} />
            {t(kind === 'scout' ? 'map.movementsScout' : 'map.movementsAttack')}
          </li>
        ))}
    </ul>
  );
}

/** A dashed line with an arrow on it, as troop movements of this kind are drawn on the map. */
function MovementIcon({ kind }: { kind: MovementKind }) {
  const color = kind === 'scout' ? 'var(--map-scout)' : 'var(--map-attack)';
  return (
    <svg viewBox="0 0 20 12" className="h-3 w-5" aria-hidden="true">
      <path d="M1 6h18" fill="none" stroke={color} strokeWidth="1.5" strokeDasharray="3 2" />
      <path d="M14 6 8 2.5v7z" fill={color} />
    </svg>
  );
}

/** The villages in view as a table, nearest first: the map without a mouse. */
function VillageList({
  villages,
  from,
  kindOf,
  ownerOf,
  onSelect,
}: {
  villages: MapVillage[];
  from: Point;
  kindOf: (village: MapVillage) => VillageKind;
  ownerOf: (village: MapVillage) => string;
  onSelect: (id: number) => void;
}) {
  const { t } = useI18n();
  const sorted = villages
    .map((village) => ({ village, away: distance(from, village) }))
    .sort((a, b) => a.away - b.away);
  if (sorted.length === 0) return <p className="text-sm text-ink-2">{t('map.emptyArea')}</p>;
  const shown = sorted.slice(0, LIST_LIMIT);
  return (
    <div className="space-y-2">
      <div className="max-h-96 overflow-y-auto rounded-md border border-line">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">{t('map.listLabel')}</caption>
          <thead className="sticky top-0 bg-surface text-xs text-ink-2">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">
                {t('map.village')}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t('map.owner')}
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                {t('map.points')}
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                {t('map.distance')}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {shown.map(({ village, away }) => (
              <tr key={village.id}>
                <td className="px-3 py-1.5">
                  <button
                    type="button"
                    onClick={() => onSelect(village.id)}
                    className="text-left underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-focus"
                  >
                    {village.name}{' '}
                    <span className="text-ink-2 tabular-nums">
                      ({t('map.coordinatesText', { x: String(village.x), y: String(village.y) })})
                    </span>
                  </button>
                </td>
                <td className="px-3 py-1.5">
                  <span className="flex items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className="size-2.5 shrink-0 rounded-[2px]"
                      style={{ background: KIND_COLORS[kindOf(village)] }}
                    />
                    {ownerOf(village)}
                  </span>
                </td>
                <td className="px-3 py-1.5 text-right tabular-nums">
                  {t('map.villagePoints', { points: village.points })}
                </td>
                <td className="px-3 py-1.5 text-right tabular-nums">
                  {t('map.squares', { count: Math.round(away * 10) / 10 })}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {sorted.length > LIST_LIMIT && (
        <p className="text-xs text-ink-2">
          {t('map.listCapped', { shown: LIST_LIMIT, count: sorted.length })}
        </p>
      )}
    </div>
  );
}

function ZoomIcon({ plus = false }: { plus?: boolean }) {
  return (
    <svg viewBox="0 0 16 16" className="size-4" aria-hidden="true">
      <path
        d={plus ? 'M3 8h10M8 3v10' : 'M3 8h10'}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
    </svg>
  );
}
