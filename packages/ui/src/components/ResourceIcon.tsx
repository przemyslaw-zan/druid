import { RESOURCES, type Resource, type Resources } from '@druid/shared';
import { useState, type ReactNode } from 'react';
import { useI18n } from '../i18n';
import { cx } from '../lib/cx';
import { resourceList } from '../lib/game';

/** A resource, or resources in all: the game's pile of all three. */
export type ResourceIconKind = Resource | 'total';

/**
 * Where each icon is in the sprite the game draws its header bar's icons from, 18 px each:
 * the game's stylesheet's ".icon.header.wood" and the rest (".resources" is the pile).
 */
const SPRITE_POSITIONS: Record<ResourceIconKind, string> = {
  total: '0 0',
  wood: '-18px 0',
  stone: '-36px 0',
  iron: '-55px 1px',
};

/**
 * The game's own icon for a resource, or for resources in all, as Druid saved it from the
 * game (see GameIcons). Nothing until it has one, or its name where `named`. In a line of
 * text it sits 4 px below the baseline, as the game's own ".icon" does, so it centres on
 * the text without lifting it.
 */
export function ResourceIcon({
  kind,
  named = false,
  className,
}: {
  kind: ResourceIconKind;
  named?: boolean;
  className?: string;
}) {
  const { t } = useI18n();
  const [missing, setMissing] = useState(false);
  const name = t(`resources.${kind}`);
  if (missing) return named ? <span>{name}</span> : null;
  return (
    <img
      src="/api/icons/header"
      alt=""
      title={name}
      width={18}
      height={18}
      className={cx('inline-block size-[18px] shrink-0 object-none align-[-4px]', className)}
      style={{ objectPosition: SPRITE_POSITIONS[kind] }}
      onError={() => setMissing(true)}
    />
  );
}

/**
 * Wood, clay and iron, as the game shows them: its icons with the amounts. Screen readers,
 * and anyone without the icons yet, get the names: "Drewno 2 · Glina 13 · Żelazo 2".
 */
export function ResourceAmounts({ resources }: { resources: Resources }) {
  const i18n = useI18n();
  const { t } = i18n;
  return (
    <span>
      <span className="sr-only">{resourceList(resources, t)}</span>
      <span aria-hidden="true" className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
        {RESOURCES.map((resource) => (
          <span
            key={resource}
            title={t(`resources.${resource}`)}
            className="inline-flex items-center gap-1"
          >
            <ResourceIcon kind={resource} named />
            <span className="tabular-nums">{i18n.formatNumber(resources[resource])}</span>
          </span>
        ))}
      </span>
    </span>
  );
}

/**
 * An amount of resources in all, as the game shows one: its pile icon, then the amount. It
 * flows with the text around it, in a sentence as in a table.
 */
export function ResourceTotal({ children }: { children: ReactNode }) {
  return (
    <span className="whitespace-nowrap tabular-nums">
      <ResourceIcon kind="total" className="mr-1" />
      {children}
    </span>
  );
}
