// How well the farming loop does, day by day (Polish days, like the game's): what it looted,
// how full its attacks came back, and how much of the time the units it may use were out
// farming rather than at home.
import {
  carryCapacity,
  type Attempt,
  type FarmDay,
  type Report,
  type WorldConfig,
} from '@druid/shared';
import { nextPolishDay, polishDay, polishMidnight } from '../util/polish-time';
import type { FarmSample, GameStore } from './game-store';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Samples further apart than this mean the loop wasn't running between them. */
export const LIVE_GAP_MS = 75 * 60_000;
/** The most days shown. */
export const STATS_DAYS = 30;
/** Attacks sent this long before the first day shown may still bring loot back in it. */
const LONGEST_TRIP_MS = DAY;

/** A stretch of time when the loop ran, and the carrying capacity it could use meanwhile. */
interface Running {
  from: number;
  to: number;
  carry: number;
}

/** The account's days as the world's store has them, up to `now`. */
export function accountFarmDays(
  store: GameStore,
  username: string,
  now: Date,
  days = STATS_DAYS,
): FarmDay[] {
  const from = statsSince(now, days);
  const read = store.lastRead(username);
  const villages = read ? store.villagesOf(read.playerId).map((own) => own.village.id) : [];
  return farmDays({
    reports: store.reportsFrom(villages, from),
    attempts: store.attemptsSince(username, from - LONGEST_TRIP_MS),
    samples: store.farmSamples(username, from - LIVE_GAP_MS),
    config: store.worldConfig() ?? null,
    now: now.getTime(),
    days,
  });
}

/**
 * The account's days, oldest first, from the first with anything to show up to today (at
 * most `days` of them).
 *
 * Loot is counted on the day of each report's battle: Druid's when the report is of one of
 * its attacks, the player's own otherwise. The rest counts only while the loop ran: from
 * the sample at the end of one sending cycle to the next, unless they are more than an hour
 * and a quarter apart (the loop wasn't running then) or the first says it stopped. Over that
 * time, the carrying capacity out on Druid's attacks (from when each was sent until it came
 * back) is set against that of all the units the loop could use, as the sample had them.
 */
export function farmDays({
  reports,
  attempts,
  samples,
  config,
  now,
  days = STATS_DAYS,
}: {
  /** The reports on attacks from the account's villages. */
  reports: readonly Report[];
  /** The account's attempts. */
  attempts: readonly Attempt[];
  /** The account's samples, oldest first. */
  samples: readonly FarmSample[];
  config: WorldConfig | null;
  now: number;
  days?: number;
}): FarmDay[] {
  const sent = attempts.filter((attempt) => attempt.outcome === 'sent');
  let earliest = Infinity;
  for (const report of reports) earliest = Math.min(earliest, Date.parse(report.at));
  for (const attempt of sent) earliest = Math.min(earliest, Date.parse(attempt.at));
  for (const sample of samples) earliest = Math.min(earliest, sample.at);
  if (!Number.isFinite(earliest)) return [];

  const byDay = new Map<string, FarmDay>();
  const today = polishDay(now);
  const first = firstDay(now, days);
  let day = polishDay(earliest) < first ? first : polishDay(earliest);
  for (;;) {
    byDay.set(day, {
      date: day,
      loot: { druid: 0, manual: 0 },
      attacks: 0,
      carried: 0,
      capacity: 0,
      runningHours: 0,
      farmingHours: 0,
      allottedHours: 0,
    });
    if (day >= today) break;
    day = nextPolishDay(day);
  }
  const on = (at: string) => byDay.get(polishDay(Date.parse(at)));

  const druid = new Set<number>();
  for (const attempt of sent) {
    if (!attempt.report) continue;
    druid.add(attempt.report.id);
    // A lone scout brings news, not loot: it is no attack here.
    if (attempt.attack.kind === 'scout') continue;
    const stats = on(attempt.report.at);
    if (!stats) continue;
    stats.loot.druid += attempt.report.carried;
    stats.attacks++;
    stats.carried += attempt.report.carried;
    stats.capacity += attempt.report.capacity;
  }
  for (const report of reports) {
    if (druid.has(report.id) || !report.loot) continue;
    const stats = on(report.at);
    if (stats) stats.loot.manual += report.loot.carried;
  }

  if (config) {
    const running = runningTimes(samples, config, now);
    for (const span of running) {
      spread(span.from, span.to, (date, hours) => {
        const stats = byDay.get(date);
        if (!stats) return;
        stats.runningHours += hours;
        stats.allottedHours += span.carry * hours;
      });
    }
    for (const attempt of sent) {
      const carry = carryCapacity(attempt.attack.units, config);
      const from = Date.parse(attempt.at);
      const to = attempt.returnsAt ? Date.parse(attempt.returnsAt) : from;
      if (carry === 0 || to <= from) continue;
      for (const span of overlapping(running, from, to)) {
        spread(Math.max(from, span.from), Math.min(to, span.to), (date, hours) => {
          const stats = byDay.get(date);
          if (stats) stats.farmingHours += carry * hours;
        });
      }
    }
  }
  return [...byDay.values()].map((stats) => ({
    ...stats,
    runningHours: round(stats.runningHours),
    farmingHours: round(stats.farmingHours),
    allottedHours: round(stats.allottedHours),
  }));
}

/**
 * When the loop ran, from its samples: each until the next, unless the gap is too long or
 * the sample allots nothing (the loop stopped then, or had nothing to farm with).
 */
function runningTimes(samples: readonly FarmSample[], config: WorldConfig, now: number) {
  const running: Running[] = [];
  samples.forEach((sample, index) => {
    const next = Math.min(samples[index + 1]?.at ?? now, now);
    const carry = carryCapacity(sample.allotted, config);
    if (carry > 0 && next > sample.at && next - sample.at <= LIVE_GAP_MS) {
      running.push({ from: sample.at, to: next, carry });
    }
  });
  return running;
}

/** The stretches (in order, not overlapping) that overlap `from`–`to`. */
function overlapping(running: readonly Running[], from: number, to: number): Running[] {
  // The first that ends after `from`, found by halving.
  let low = 0;
  let high = running.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((running[middle]?.to ?? 0) <= from) low = middle + 1;
    else high = middle;
  }
  const found: Running[] = [];
  for (const span of running.slice(low)) {
    if (span.from >= to) break;
    found.push(span);
  }
  return found;
}

/** Splits `from`–`to` at Polish midnights, giving each day its hours. */
function spread(from: number, to: number, add: (date: string, hours: number) => void) {
  let start = from;
  while (start < to) {
    const date = polishDay(start);
    const end = Math.min(to, polishMidnight(nextPolishDay(date)));
    add(date, (end - start) / HOUR);
    start = end;
  }
}

/** When the first of the days shown begins. */
export function statsSince(now: Date, days = STATS_DAYS): number {
  return polishMidnight(firstDay(now.getTime(), days));
}

/** The first of the last `days` Polish days, up to the one `now` is in. */
function firstDay(now: number, days: number): string {
  // Noon of that day, safely inside it whatever the clocks did in between.
  return polishDay(polishMidnight(polishDay(now)) - (days - 1) * DAY + 12 * HOUR);
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
