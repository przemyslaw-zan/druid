import type { UnitCounts } from '@druid/shared';
import { useState } from 'react';
import { useI18n } from '../i18n';
import { unitList, unitName } from '../lib/game';

/**
 * The game's own icon for a unit, as Druid saved it from the game (see GameIcons); the
 * unit's name until it has one (before the first read of the game, or if the game's
 * servers were down).
 */
export function UnitIcon({ unit, decorative = false }: { unit: string; decorative?: boolean }) {
  const { t } = useI18n();
  const [missing, setMissing] = useState(false);
  const name = unitName(unit, t);
  if (missing) return decorative ? null : <span>{name}</span>;
  return (
    <img
      src={`/api/icons/${unit}`}
      alt={decorative ? '' : name}
      title={name}
      width={18}
      height={18}
      className="inline-block size-[18px] shrink-0"
      onError={() => setMissing(true)}
    />
  );
}

/**
 * Units and how many of each, as the game shows them: its icons with the numbers. Screen
 * readers, and anyone without the icons yet, get the names: "Pikinier 10, Miecznik 5".
 */
export function Units({ units, order }: { units: UnitCounts; order: readonly string[] }) {
  const i18n = useI18n();
  const { t } = i18n;
  const ids = [...order, ...Object.keys(units).filter((id) => !order.includes(id))].filter(
    (id) => (units[id] ?? 0) > 0,
  );
  return (
    <span>
      <span className="sr-only">{unitList(units, order, t)}</span>
      <span aria-hidden="true" className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
        {ids.map((id) => (
          <span key={id} title={unitName(id, t)} className="inline-flex items-center gap-1">
            <UnitIconOrName unit={id} />
            <span className="tabular-nums">{i18n.formatNumber(units[id] ?? 0)}</span>
          </span>
        ))}
      </span>
    </span>
  );
}

/** In a list of units: the icon, or the name where there is no icon. */
function UnitIconOrName({ unit }: { unit: string }) {
  const { t } = useI18n();
  const [missing, setMissing] = useState(false);
  if (missing) return <span>{unitName(unit, t)}</span>;
  return (
    <img
      src={`/api/icons/${unit}`}
      alt=""
      width={18}
      height={18}
      className="inline-block size-[18px] shrink-0"
      onError={() => setMissing(true)}
    />
  );
}
