import { limitCount, type UnitLimit } from '@druid/shared';
import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { cx } from '../lib/cx';
import { unitName } from '../lib/game';
import { CountField } from './ui';

/** One of a kind: a checkbox rather than a slider. */
const KNIGHT = 'knight';

interface UnitLimitControlProps {
  unit: string;
  /** All the village has of the unit: at home and out. */
  owned: number;
  /** Undefined: no limit, all of them may farm. */
  limit: UnitLimit | undefined;
  /** With the new limit, or undefined for none. */
  onChange: (limit: UnitLimit | undefined) => void;
}

/**
 * How many of a unit Druid may have out farming at once: a slider, in percent of all the
 * village has or in units, switched with "%" and "szt."; for the rycerz, a checkbox.
 */
export function UnitLimitControl(props: UnitLimitControlProps) {
  if (props.unit === KNIGHT) return <KnightLimit {...props} />;
  // A newly saved limit starts the slider afresh, in its mode.
  return <LimitSlider key={JSON.stringify(props.limit ?? null)} {...props} />;
}

function KnightLimit({ unit, limit, onChange }: UnitLimitControlProps) {
  const { t } = useI18n();
  const farms = limit === undefined || limitCount(limit, 1) > 0;
  return (
    <label className="inline-flex items-center gap-2 text-sm">
      <input
        type="checkbox"
        checked={farms}
        aria-label={t('game.limitLabel', { unit: unitName(unit, t) })}
        onChange={(event) => onChange(event.target.checked ? undefined : 0)}
        className="size-4 accent-accent"
      />
      {t('game.knightFarms')}
    </label>
  );
}

function LimitSlider({ unit, owned, limit, onChange }: UnitLimitControlProps) {
  const { t } = useI18n();
  const name = unitName(unit, t);
  // No limit is all of them: 100%.
  const percent = limit === undefined || typeof limit !== 'number';
  const saved = limit === undefined ? 100 : typeof limit === 'number' ? limit : limit.percent;
  const [value, setValue] = useState(saved);
  const committed = useRef(saved);
  const slider = useRef<HTMLInputElement>(null);
  const max = percent ? 100 : Math.max(owned, saved);
  const count = percent ? limitCount({ percent: value }, owned) : value;

  const commit = (next: number) => {
    if (next === committed.current) return;
    committed.current = next;
    onChange(percent ? (next >= 100 ? undefined : { percent: next }) : next);
  };
  // The slider's own change event: once the pointer lets go, or a key moved it; dragging
  // only moves it here.
  useEffect(() => {
    const element = slider.current;
    if (!element) return;
    const done = () => commit(Number(element.value));
    element.addEventListener('change', done);
    return () => element.removeEventListener('change', done);
  });

  const switchTo = (toPercent: boolean) => {
    if (toPercent === percent) return;
    if (toPercent) {
      const share = owned > 0 ? Math.round((Math.min(value, owned) / owned) * 100) : 100;
      onChange(share >= 100 ? undefined : { percent: share });
    } else {
      onChange(count);
    }
  };

  return (
    <div className="flex items-center justify-end gap-2 whitespace-nowrap">
      <input
        ref={slider}
        type="range"
        min={0}
        max={max}
        step={1}
        value={value}
        disabled={max === 0}
        aria-label={t('game.limitLabel', { unit: name })}
        aria-valuetext={
          percent
            ? t('game.limitPercentText', { percent: value, count, owned })
            : t('game.limitCountText', { count: value, owned })
        }
        onChange={(event) => setValue(Number(event.target.value))}
        onBlur={() => commit(value)}
        className="w-32 shrink-0 accent-accent"
      />
      <CountField
        label={t(percent ? 'game.limitPercentLabel' : 'game.limitCountLabel', { unit: name })}
        value={value}
        max={percent ? 100 : 1_000_000}
        onCommit={(next) => {
          setValue(next);
          commit(next);
        }}
      />
      <div
        role="group"
        aria-label={t('game.limitMode', { unit: name })}
        className="inline-flex overflow-hidden rounded-md border border-line-strong text-xs"
      >
        <ModeButton
          pressed={percent}
          label={t('game.limitInPercent')}
          onClick={() => switchTo(true)}
        >
          %
        </ModeButton>
        <ModeButton
          pressed={!percent}
          label={t('game.limitInCount')}
          onClick={() => switchTo(false)}
        >
          {t('game.limitCountUnit')}
        </ModeButton>
      </div>
      <span className="w-20 text-xs text-ink-2 tabular-nums">
        {t('game.limitOf', { count, owned })}
      </span>
    </div>
  );
}

function ModeButton({
  pressed,
  label,
  onClick,
  children,
}: {
  pressed: boolean;
  label: string;
  onClick: () => void;
  children: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      aria-label={label}
      onClick={onClick}
      className={cx(
        'px-2 py-1 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus',
        pressed ? 'bg-accent text-white' : 'bg-surface text-ink-2 hover:text-ink',
      )}
    >
      {children}
    </button>
  );
}
