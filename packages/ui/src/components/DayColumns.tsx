import { useRef, type ReactNode } from 'react';
import { useWidth } from '../hooks/useWidth';
import { niceTicks } from '../lib/map';

const HEIGHT = 128;
const MARGIN = { top: 8, right: 4, bottom: 22, left: 52 };
/** The widest a column gets, when there are only a few days. */
const MAX_BAR = 28;
/** The surface between fills: between columns at the least, and between parts of one. */
const GAP = 2;
const RADIUS = 4;
/** How tall a column of 0 is drawn: there, but nothing. */
const ZERO_HEIGHT = 2;
/** Room for one day's label under the axis. */
const LABEL_WIDTH = 56;

/** One part of every day's column: its colour, and a value per day (null: nothing). */
export interface ColumnPart {
  color: string;
  values: readonly (number | null)[];
}

/** The day pointed at in one of the charts side by side, and whether in this one. */
export interface DayHover {
  index: number;
  here: boolean;
}

/**
 * A column per day, its parts stacked from the axis up in the order given. Pointing at a
 * day highlights it here and in the charts beside this one, and this chart shows what
 * `tooltip` gives for it. The table view shows the same figures without pointing.
 */
export function DayColumns({
  days,
  parts,
  top,
  tick,
  dayLabel,
  label,
  hovered,
  onHover,
  tooltip,
}: {
  /** Days as "2026-11-28", oldest first. */
  days: readonly string[];
  parts: readonly ColumnPart[];
  /** The top of the scale; by default a round number at or above the tallest column. */
  top?: number;
  /** How a value on the axis reads. */
  tick: (value: number) => string;
  /** How a day reads under the axis. */
  dayLabel: (day: string) => string;
  /** What the chart shows, for screen readers. */
  label: string;
  hovered: DayHover | null;
  onHover: (index: number | null) => void;
  tooltip: (index: number) => ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const width = useWidth(box) || 560;
  const plotWidth = Math.max(width - MARGIN.left - MARGIN.right, 1);
  const plotHeight = HEIGHT - MARGIN.top - MARGIN.bottom;
  const totals = days.map((_, index) =>
    parts.reduce((total, part) => total + (part.values[index] ?? 0), 0),
  );
  const ticks = top === undefined ? niceTicks(Math.max(0, ...totals), 3) : [0, top / 2, top];
  const scaleTop = ticks.at(-1) || 1;
  const band = plotWidth / Math.max(days.length, 1);
  const bar = Math.max(1, Math.min(MAX_BAR, band - Math.max(GAP, band * 0.3)));
  const left = (index: number) => MARGIN.left + band * index + (band - bar) / 2;
  const y = (value: number) =>
    MARGIN.top + plotHeight - (Math.min(value, scaleTop) / scaleTop) * plotHeight;
  const baseline = y(0);
  // Labels a few days apart, counted back from the last day, so it always has one.
  const every = Math.max(
    1,
    Math.ceil(days.length / Math.max(1, Math.floor(plotWidth / LABEL_WIDTH))),
  );
  const last = days.length - 1;
  const active = hovered && hovered.index >= 0 && hovered.index <= last ? hovered : null;
  const activeCentre = active ? left(active.index) + bar / 2 : 0;

  return (
    <div ref={box} className="relative">
      <svg
        width={width}
        height={HEIGHT}
        role="img"
        aria-label={label}
        className="block max-w-full overflow-visible"
        onPointerLeave={() => onHover(null)}
      >
        {ticks.map((value) => (
          <g key={value}>
            <line
              x1={MARGIN.left}
              x2={MARGIN.left + plotWidth}
              y1={y(value)}
              y2={y(value)}
              stroke={value === 0 ? 'var(--axis)' : 'var(--grid)'}
              strokeWidth={1}
            />
            <text
              x={MARGIN.left - 8}
              y={y(value)}
              textAnchor="end"
              dominantBaseline="middle"
              className="fill-ink-2 text-[11px] tabular-nums"
            >
              {tick(value)}
            </text>
          </g>
        ))}
        {active && (
          <rect
            x={MARGIN.left + band * active.index}
            y={MARGIN.top}
            width={band}
            height={plotHeight}
            rx={RADIUS}
            className="fill-ink/5"
          />
        )}
        {days.map((day, index) => {
          const filled = parts
            .map((part) => ({ color: part.color, value: part.values[index] ?? 0 }))
            .filter((part) => part.value > 0);
          const zero = parts.find((part) => part.values[index] === 0);
          if (filled.length === 0 && zero) {
            // Measured and nothing: a sliver on the axis, unlike a day with no figure at all.
            return (
              <rect
                key={day}
                x={left(index)}
                y={baseline - ZERO_HEIGHT}
                width={bar}
                height={ZERO_HEIGHT}
                fill={zero.color}
              />
            );
          }
          let below = 0;
          return (
            <g key={day}>
              {filled.map((part, n) => {
                // Each part above the first leaves the surface showing between them.
                const bottom = y(below) - (n > 0 ? GAP : 0);
                below += part.value;
                const top = y(below);
                if (bottom - top < 0.5) return null;
                return (
                  <path
                    key={n}
                    d={column(left(index), top, bar, bottom, n === filled.length - 1)}
                    fill={part.color}
                  />
                );
              })}
            </g>
          );
        })}
        {days.map((day, index) =>
          (last - index) % every === 0 ? (
            <text
              key={day}
              x={index === last ? left(index) + bar : left(index) + bar / 2}
              y={HEIGHT - 6}
              textAnchor={index === last ? 'end' : 'middle'}
              className="fill-ink-2 text-[11px] tabular-nums"
            >
              {dayLabel(day)}
            </text>
          ) : null,
        )}
        {/* Whole-height targets, wider than the columns, for pointing at a day. */}
        {days.map((day, index) => (
          <rect
            key={day}
            data-day={day}
            x={MARGIN.left + band * index}
            y={MARGIN.top}
            width={band}
            height={plotHeight}
            fill="transparent"
            onPointerEnter={() => onHover(index)}
          />
        ))}
        <line
          x1={MARGIN.left}
          x2={MARGIN.left + plotWidth}
          y1={baseline}
          y2={baseline}
          stroke="var(--axis)"
          strokeWidth={1}
          pointerEvents="none"
        />
      </svg>
      {active?.here && (
        <div
          className="pointer-events-none absolute top-0 z-10 rounded-md border border-line bg-surface px-2 py-1 text-xs whitespace-nowrap shadow-sm"
          style={
            activeCentre > width / 2
              ? { right: width - activeCentre + bar / 2 + 6 }
              : { left: activeCentre + bar / 2 + 6 }
          }
        >
          {tooltip(active.index)}
        </div>
      )}
    </div>
  );
}

/** A column from `bottom` up to `top`; the part at the data's end has its top corners rounded. */
function column(left: number, top: number, width: number, bottom: number, end: boolean): string {
  const r = end ? Math.min(RADIUS, width / 2, bottom - top) : 0;
  const right = left + width;
  return [
    `M${left},${bottom}`,
    `V${top + r}`,
    `A${r},${r} 0 0 1 ${left + r},${top}`,
    `H${right - r}`,
    `A${r},${r} 0 0 1 ${right},${top + r}`,
    `V${bottom}`,
    'Z',
  ].join('');
}
