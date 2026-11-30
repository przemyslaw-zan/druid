// Polish time, which the game runs on: what its pages show, and where its days begin and
// end (midnight in Warsaw, summer time included).

const WARSAW = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Warsaw',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
  hourCycle: 'h23',
});

const DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Warsaw',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** The instant a Polish wall-clock time stands for; month from 1. */
export function polishInstant(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
  milliseconds = 0,
): number {
  const wall = Date.UTC(year, month - 1, day, hour, minute, second, milliseconds);
  // The offset at the wall-clock time read as UTC is right except near a change of the
  // clocks, so it is looked up once more at the instant it gives.
  return wall - warsawOffset(wall - warsawOffset(wall));
}

/** The Polish date of an instant, e.g. "2026-11-28". */
export function polishDay(instant: number): string {
  return DAY.format(instant);
}

/** When a Polish date ("2026-11-28") begins. */
export function polishMidnight(day: string): number {
  const [year, month, date] = day.split('-').map(Number);
  return polishInstant(year ?? 1970, month ?? 1, date ?? 1);
}

/** The Polish date after this one. */
export function nextPolishDay(day: string): string {
  // Noon the next day is safely inside it, whatever the clocks did.
  return polishDay(polishMidnight(day) + 36 * 3_600_000);
}

/** How far Polish time is ahead of UTC at an instant, in milliseconds. */
function warsawOffset(instant: number): number {
  const parts = Object.fromEntries(
    WARSAW.formatToParts(instant).map(({ type, value }) => [type, Number(value)]),
  );
  const asUtc = Date.UTC(
    parts.year!,
    parts.month! - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  return asUtc - Math.floor(instant / 1000) * 1000;
}
