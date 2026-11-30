import { describe, expect, it } from 'vitest';
import { nextPolishDay, polishDay, polishInstant, polishMidnight } from './polish-time';

const iso = (instant: number) => new Date(instant).toISOString();

describe('Polish time', () => {
  it('reads a wall-clock time in winter and in summer', () => {
    expect(iso(polishInstant(2026, 11, 28, 13, 5, 9))).toBe('2026-11-28T12:05:09.000Z');
    expect(iso(polishInstant(2026, 7, 1, 12))).toBe('2026-07-01T10:00:00.000Z');
  });

  it('gives the Polish date of an instant, which is ahead of UTC', () => {
    expect(polishDay(Date.parse('2026-11-27T22:59:59.000Z'))).toBe('2026-11-27');
    expect(polishDay(Date.parse('2026-11-27T23:00:00.000Z'))).toBe('2026-11-28');
    expect(polishDay(Date.parse('2026-07-01T22:00:00.000Z'))).toBe('2026-07-02');
  });

  it('finds where days begin, also on the days the clocks change', () => {
    expect(iso(polishMidnight('2026-11-28'))).toBe('2026-11-27T23:00:00.000Z');
    // The clocks go forward on 29 March and back on 25 October: days of 23 and 25 hours.
    expect(iso(polishMidnight('2026-03-29'))).toBe('2026-03-28T23:00:00.000Z');
    expect(iso(polishMidnight('2026-03-30'))).toBe('2026-03-29T22:00:00.000Z');
    expect(iso(polishMidnight('2026-10-25'))).toBe('2026-10-24T22:00:00.000Z');
    expect(iso(polishMidnight('2026-10-26'))).toBe('2026-10-25T23:00:00.000Z');
  });

  it('goes on to the next day, over the end of a month and of a year', () => {
    expect(nextPolishDay('2026-03-29')).toBe('2026-03-30');
    expect(nextPolishDay('2026-10-25')).toBe('2026-10-26');
    expect(nextPolishDay('2026-11-30')).toBe('2026-12-01');
    expect(nextPolishDay('2026-12-31')).toBe('2027-01-01');
  });
});
