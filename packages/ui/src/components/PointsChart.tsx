import type { VillageChange } from '@druid/shared';
import { useRef, useState } from 'react';
import { useWidth } from '../hooks/useWidth';
import { useI18n } from '../i18n';
import { niceTicks } from '../lib/map';

const HEIGHT = 180;
const MARGIN = { top: 12, right: 52, bottom: 24, left: 44 };
const DAY = 24 * 60 * 60 * 1000;

/**
 * A village's points over time as a step line: points stay the same until the next change.
 * Hovering snaps a crosshair to the nearest change. Needs at least two changes; the table
 * in VillagePanel shows the same values without hovering.
 */
export function PointsChart({
  history,
  until,
  color,
  label,
}: {
  history: VillageChange[];
  /** The end of the time axis: when the map was last updated. */
  until: string;
  color: string;
  label: string;
}) {
  const i18n = useI18n();
  const box = useRef<HTMLDivElement>(null);
  const width = useWidth(box) || 560;
  const [hovered, setHovered] = useState<number | null>(null);

  const times = history.map((change) => Date.parse(change.at));
  const start = times[0] ?? 0;
  const end = Math.max(Date.parse(until), times.at(-1) ?? start);
  const ticks = niceTicks(Math.max(...history.map((change) => change.points)));
  const top = ticks.at(-1) ?? 1;
  const plotWidth = Math.max(width - MARGIN.left - MARGIN.right, 1);
  const plotHeight = HEIGHT - MARGIN.top - MARGIN.bottom;
  const x = (time: number) => MARGIN.left + ((time - start) / (end - start || 1)) * plotWidth;
  const y = (points: number) => MARGIN.top + plotHeight - (points / top) * plotHeight;

  let path = '';
  history.forEach((change, index) => {
    const at = x(times[index] ?? start);
    path += index === 0 ? `M${at},${y(change.points)}` : `H${at}V${y(change.points)}`;
  });
  path += `H${x(end)}`;

  const timeFormat = new Intl.DateTimeFormat(
    i18n.language,
    end - start > 2 * DAY
      ? { day: 'numeric', month: 'short' }
      : { hour: '2-digit', minute: '2-digit' },
  );
  const numbers = new Intl.NumberFormat(i18n.language);
  const timeTicks = [0, 1, 2, 3].map((step) => start + ((end - start) * step) / 3);
  const last = history.at(-1);
  const active = hovered === null ? undefined : history[hovered];
  const activeX = hovered === null ? 0 : x(times[hovered] ?? start);

  const pick = (clientX: number, element: SVGElement) => {
    const offset = clientX - element.getBoundingClientRect().left;
    let nearest = 0;
    times.forEach((time, index) => {
      if (Math.abs(x(time) - offset) < Math.abs(x(times[nearest] ?? start) - offset))
        nearest = index;
    });
    setHovered(nearest);
  };

  return (
    <div ref={box} className="relative">
      <svg
        width={width}
        height={HEIGHT}
        role="img"
        aria-label={label}
        className="block max-w-full overflow-visible"
        onPointerMove={(event) => pick(event.clientX, event.currentTarget)}
        onPointerLeave={() => setHovered(null)}
      >
        {ticks.map((tick) => (
          <g key={tick}>
            <line
              x1={MARGIN.left}
              x2={MARGIN.left + plotWidth}
              y1={y(tick)}
              y2={y(tick)}
              stroke={tick === 0 ? 'var(--axis)' : 'var(--grid)'}
              strokeWidth={1}
            />
            <text
              x={MARGIN.left - 8}
              y={y(tick)}
              textAnchor="end"
              dominantBaseline="middle"
              className="fill-ink-2 text-[11px] tabular-nums"
            >
              {numbers.format(tick)}
            </text>
          </g>
        ))}
        {timeTicks.map((time, index) => (
          <text
            key={time}
            x={x(time)}
            y={HEIGHT - 6}
            textAnchor={index === 0 ? 'start' : index === timeTicks.length - 1 ? 'end' : 'middle'}
            className="fill-ink-2 text-[11px] tabular-nums"
          >
            {timeFormat.format(time)}
          </text>
        ))}
        <path
          d={path}
          fill="none"
          stroke={color}
          strokeWidth={2}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {last && (
          <>
            <circle
              cx={x(end)}
              cy={y(last.points)}
              r={4}
              fill={color}
              stroke="var(--surface)"
              strokeWidth={2}
            />
            <text
              x={x(end) + 8}
              y={y(last.points)}
              dominantBaseline="middle"
              className="fill-ink text-xs font-medium tabular-nums"
            >
              {i18n.t('map.villagePoints', { points: last.points })}
            </text>
          </>
        )}
        {active && (
          <>
            <line
              x1={activeX}
              x2={activeX}
              y1={MARGIN.top}
              y2={MARGIN.top + plotHeight}
              stroke="var(--axis)"
              strokeWidth={1}
            />
            <circle
              cx={activeX}
              cy={y(active.points)}
              r={4}
              fill={color}
              stroke="var(--surface)"
              strokeWidth={2}
            />
          </>
        )}
      </svg>
      {active && (
        <div
          className="pointer-events-none absolute top-0 rounded-md border border-line bg-surface px-2 py-1 text-xs shadow-sm"
          style={activeX > width / 2 ? { right: width - activeX + 8 } : { left: activeX + 8 }}
        >
          <div className="font-semibold tabular-nums">
            {i18n.t('map.villagePoints', { points: active.points })}
          </div>
          <div className="text-ink-2">{i18n.formatDateTime(active.at)}</div>
        </div>
      )}
    </div>
  );
}
