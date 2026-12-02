import {
  accountKey,
  type AccountInWorld,
  type FarmDay,
  type Language,
  type RelicFind,
  type World,
} from '@druid/shared';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState, type ReactNode } from 'react';
import { api, errorText } from '../api';
import { useI18n } from '../i18n';
import { durationText } from '../lib/game';
import { rich } from '../lib/rich';
import { ResourceTotal } from './ResourceIcon';
import { DayColumns, type DayHover } from './DayColumns';
import { InfoTip } from './InfoTip';
import { Button, Card } from './ui';

const DRUID = 'var(--chart-druid)';
const OTHER = 'var(--chart-other)';

type Chart = 'loot' | 'uptime' | 'fill';

/**
 * How well the farming loop does, day by day: what it looted, how much of the time the units
 * it may use were out farming, and how full they came back, for the account and world chosen
 * above the tabs. Over weeks, it shows whether a change to the plan made farming better.
 */
export function FarmStatsCard({ current }: { current: AccountInWorld | null }) {
  const { t } = useI18n();
  return (
    <Card title={t('stats.title')} description={t('stats.description')}>
      {current ? (
        <WorldStats
          key={`${current.world.id}/${current.account.username}`}
          world={current.world}
          username={current.account.username}
        />
      ) : (
        <p className="text-sm text-ink-2">{t('stats.noAccounts')}</p>
      )}
    </Card>
  );
}

function WorldStats({ world, username }: { world: World; username: string }) {
  const i18n = useI18n();
  const { t } = i18n;
  // Every cycle that ends refreshes it; this keeps today's figures going in between.
  const stats = useQuery({
    queryKey: ['game', world.id, 'stats'],
    queryFn: () => api.getFarmStats(world.id),
    refetchInterval: 5 * 60_000,
  });

  if (stats.isPending) return <p className="text-sm text-ink-2">{t('stats.loading')}</p>;
  if (stats.isError) {
    return (
      <p role="alert" className="text-sm text-critical-ink">
        {errorText(stats.error, i18n)}
      </p>
    );
  }
  const account = stats.data.accounts.find(
    (candidate) => accountKey(candidate.username) === accountKey(username),
  );
  return account && account.days.length > 0 ? (
    <AccountStats days={account.days} relics={account.relics} />
  ) : (
    <p className="text-sm text-ink-2">{t('stats.empty')}</p>
  );
}

function AccountStats({ days, relics }: { days: FarmDay[]; relics: RelicFind[] }) {
  const i18n = useI18n();
  const { t } = i18n;
  const format = useFormats(i18n.language);
  const [hover, setHover] = useState<{ index: number; chart: Chart } | null>(null);
  const [table, setTable] = useState(false);

  const dates = days.map((day) => day.date);
  const uptime = days.map((day) => share(day.farmingHours, day.allottedHours));
  const fill = days.map((day) => share(day.carried, day.capacity));
  const sum = (pick: (day: FarmDay) => number) => days.reduce((total, day) => total + pick(day), 0);
  const druidLoot = sum((day) => day.loot.druid);
  const manualLoot = sum((day) => day.loot.manual);
  const uptimeOverall = share(
    sum((day) => day.farmingHours),
    sum((day) => day.allottedHours),
  );
  const fillOverall = share(
    sum((day) => day.carried),
    sum((day) => day.capacity),
  );

  const hovered = (chart: Chart): DayHover | null =>
    hover && { index: hover.index, here: hover.chart === chart };
  const onHover = (chart: Chart) => (index: number | null) =>
    setHover(index === null ? null : { index, chart });
  // The last day is today, still going.
  const dayTitle = (index: number) => {
    const date = format.longDay(dates[index] ?? '');
    return index === dates.length - 1 ? t('stats.today', { date }) : date;
  };
  const percentTick = (value: number) => format.percent(value / 100);
  const asPercent = (values: (number | null)[]) =>
    values.map((value) => (value === null ? null : value * 100));
  const chart = {
    days: dates,
    dayLabel: format.shortDay,
  };

  return (
    <div className="space-y-6">
      <ChartBlock
        title={t('stats.loot')}
        figure={rich((marks) => t('stats.total', marks), {
          total: <ResourceTotal>{i18n.formatNumber(druidLoot + manualLoot)}</ResourceTotal>,
        })}
        legend={
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-2">
            <LegendItem color={DRUID} label={t('stats.druid')} value={druidLoot} />
            <LegendItem color={OTHER} label={t('stats.manual')} value={manualLoot} />
          </ul>
        }
      >
        <DayColumns
          {...chart}
          parts={[
            { color: DRUID, values: days.map((day) => day.loot.druid) },
            { color: OTHER, values: days.map((day) => day.loot.manual) },
          ]}
          tick={format.compact}
          label={t('stats.lootLabel')}
          hovered={hovered('loot')}
          onHover={onHover('loot')}
          tooltip={(index) => {
            const day = days[index];
            if (!day) return null;
            return (
              <>
                <div className="font-semibold">{dayTitle(index)}</div>
                <TooltipRow color={DRUID} label={t('stats.druid')}>
                  <ResourceTotal>{i18n.formatNumber(day.loot.druid)}</ResourceTotal>
                </TooltipRow>
                <TooltipRow color={OTHER} label={t('stats.manual')}>
                  <ResourceTotal>{i18n.formatNumber(day.loot.manual)}</ResourceTotal>
                </TooltipRow>
              </>
            );
          }}
        />
      </ChartBlock>

      <ChartBlock
        title={t('stats.uptime')}
        hint={t('stats.uptimeHint')}
        figure={
          uptimeOverall === null
            ? undefined
            : t('stats.average', { percent: format.percent(uptimeOverall) })
        }
      >
        <DayColumns
          {...chart}
          parts={[{ color: DRUID, values: asPercent(uptime) }]}
          top={100}
          tick={percentTick}
          label={t('stats.uptimeLabel')}
          hovered={hovered('uptime')}
          onHover={onHover('uptime')}
          tooltip={(index) => {
            const day = days[index];
            const value = uptime[index];
            if (!day) return null;
            return (
              <>
                <div className="font-semibold">{dayTitle(index)}</div>
                {value !== undefined && value !== null && (
                  <div className="tabular-nums">{format.percent(value)}</div>
                )}
                <div className="text-ink-2">
                  {day.runningHours > 0
                    ? t('stats.running', { duration: durationText(day.runningHours, t) })
                    : t('stats.notRunning')}
                </div>
              </>
            );
          }}
        />
      </ChartBlock>

      <ChartBlock
        title={t('stats.fill')}
        hint={t('stats.fillHint')}
        figure={
          fillOverall === null
            ? undefined
            : t('stats.average', { percent: format.percent(fillOverall) })
        }
      >
        <DayColumns
          {...chart}
          parts={[{ color: DRUID, values: asPercent(fill) }]}
          top={100}
          tick={percentTick}
          label={t('stats.fillLabel')}
          hovered={hovered('fill')}
          onHover={onHover('fill')}
          tooltip={(index) => {
            const day = days[index];
            const value = fill[index];
            if (!day) return null;
            return (
              <>
                <div className="font-semibold">{dayTitle(index)}</div>
                {value !== undefined && value !== null && (
                  <div className="tabular-nums">
                    {format.percent(value)} ·{' '}
                    {t('stats.carried', { carried: day.carried, capacity: day.capacity })}
                  </div>
                )}
                <div className="text-ink-2">{t('stats.attacks', { count: day.attacks })}</div>
              </>
            );
          }}
        />
      </ChartBlock>

      {relics.length > 0 && <RelicFinds relics={relics} />}

      <div className="space-y-3">
        <Button size="small" aria-expanded={table} onClick={() => setTable(!table)}>
          {table ? t('stats.hideTable') : t('stats.showTable')}
        </Button>
        {table && <StatsTable days={days} format={format} />}
      </div>
    </div>
  );
}

/** The relics the account's attacks found, newest first, and on which try each. */
function RelicFinds({ relics }: { relics: RelicFind[] }) {
  const i18n = useI18n();
  const { t } = i18n;
  const title = t('stats.relics');
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1">
        <h4 className="text-sm font-medium">{title}</h4>
        <InfoTip topic={title}>{t('stats.relicsHint')}</InfoTip>
      </div>
      <ul aria-label={title} className="divide-y divide-line rounded-md border border-line text-sm">
        {relics.map((find) => (
          <li key={find.at} className="flex flex-wrap items-center gap-x-3 px-3 py-1.5">
            <span className="font-medium">{find.name}</span>
            <span className="text-ink-2 tabular-nums">{i18n.formatDateTime(find.at)}</span>
            <span className="ml-auto flex items-center gap-1 tabular-nums">
              {find.tries === null ? (
                <>
                  {t('stats.relicTryUnknown')}
                  <InfoTip topic={t('stats.relicTryUnknown')}>
                    {t('stats.relicTryUnknownHint')}
                  </InfoTip>
                </>
              ) : (
                t('stats.relicTry', { count: find.tries })
              )}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ChartBlock({
  title,
  hint,
  figure,
  legend,
  children,
}: {
  title: string;
  hint?: string;
  /** The figure for all the days shown. */
  figure?: ReactNode;
  legend?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <div className="flex items-center gap-1">
          <h4 className="text-sm font-medium">{title}</h4>
          {hint && <InfoTip topic={title}>{hint}</InfoTip>}
        </div>
        {figure && <span className="text-sm tabular-nums">{figure}</span>}
      </div>
      {legend}
      {children}
    </div>
  );
}

function LegendItem({ color, label, value }: { color: string; label: string; value: number }) {
  const i18n = useI18n();
  return (
    <li className="flex items-center gap-1.5">
      <Swatch color={color} />
      {label}
      <span className="text-ink tabular-nums">{i18n.formatNumber(value)}</span>
    </li>
  );
}

function TooltipRow({
  color,
  label,
  children,
}: {
  color: string;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center gap-1.5">
      <Swatch color={color} />
      <span className="text-ink-2">{label}</span>
      <span className="ml-auto pl-2 tabular-nums">{children}</span>
    </div>
  );
}

function Swatch({ color }: { color: string }) {
  return (
    <span
      aria-hidden="true"
      className="size-2.5 shrink-0 rounded-sm"
      style={{ background: color }}
    />
  );
}

/** The same figures as the charts, newest day first. */
function StatsTable({ days, format }: { days: FarmDay[]; format: Formats }) {
  const i18n = useI18n();
  const { t } = i18n;
  const percent = (value: number | null) =>
    value === null ? t('stats.none') : format.percent(value);
  const header = (text: string, end = true) => (
    <th scope="col" className={`px-3 py-2 font-medium ${end ? 'text-right' : ''}`}>
      {text}
    </th>
  );
  return (
    <div className="max-h-80 overflow-auto rounded-md border border-line">
      <table className="w-full min-w-[40rem] text-left text-sm">
        <caption className="sr-only">{t('stats.tableLabel')}</caption>
        <thead className="sticky top-0 bg-surface text-xs text-ink-2">
          <tr>
            {header(t('stats.day'), false)}
            {header(t('stats.druidLoot'))}
            {header(t('stats.manualLoot'))}
            {header(t('stats.attackCount'))}
            {header(t('stats.fill'))}
            {header(t('stats.uptime'))}
            {header(t('stats.runningTime'))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {[...days].reverse().map((day) => (
            <tr key={day.date}>
              <th scope="row" className="px-3 py-1.5 font-normal whitespace-nowrap">
                {format.longDay(day.date)}
              </th>
              <td className="px-3 py-1.5 text-right tabular-nums">
                <ResourceTotal>{i18n.formatNumber(day.loot.druid)}</ResourceTotal>
              </td>
              <td className="px-3 py-1.5 text-right tabular-nums">
                <ResourceTotal>{i18n.formatNumber(day.loot.manual)}</ResourceTotal>
              </td>
              <td className="px-3 py-1.5 text-right tabular-nums">
                {i18n.formatNumber(day.attacks)}
              </td>
              <td className="px-3 py-1.5 text-right tabular-nums">
                {percent(share(day.carried, day.capacity))}
              </td>
              <td className="px-3 py-1.5 text-right tabular-nums">
                {percent(share(day.farmingHours, day.allottedHours))}
              </td>
              <td className="px-3 py-1.5 text-right whitespace-nowrap tabular-nums">
                {day.runningHours > 0 ? durationText(day.runningHours, t) : t('stats.none')}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The part of a whole, or null when there is no whole. */
function share(part: number, whole: number): number | null {
  return whole > 0 ? Math.min(1, part / whole) : null;
}

interface Formats {
  /** "15 tys." */
  compact: (value: number) => string;
  /** "78%", from 0.78 */
  percent: (share: number) => string;
  /** "28 lis" */
  shortDay: (day: string) => string;
  /** "sob., 28 lis" */
  longDay: (day: string) => string;
}

function useFormats(language: Language): Formats {
  return useMemo(() => {
    const compact = new Intl.NumberFormat(language, {
      notation: 'compact',
      maximumFractionDigits: 1,
    });
    const percent = new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 0 });
    // A day is a date, not a moment: read and shown in UTC, it can't shift.
    const short = new Intl.DateTimeFormat(language, {
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    });
    const long = new Intl.DateTimeFormat(language, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    });
    const utc = (day: string) => {
      const [year, month, date] = day.split('-').map(Number);
      return Date.UTC(year ?? 1970, (month ?? 1) - 1, date ?? 1);
    };
    return {
      compact: (value) => compact.format(value),
      percent: (value) => percent.format(value),
      shortDay: (day) => short.format(utc(day)),
      longDay: (day) => long.format(utc(day)),
    };
  }, [language]);
}
