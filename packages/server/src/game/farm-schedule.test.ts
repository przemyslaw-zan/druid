import type { Command } from '@druid/shared';
import { describe, expect, it } from 'vitest';
import {
  BATCH_MS,
  HEARTBEAT_MS,
  homecomingsOf,
  LOOKAHEAD_STEP_MS,
  MIN_GAP_MS,
  nextWake,
  RETURN_MARGIN_MS,
} from './farm-schedule';

const NOW = Date.parse('2026-11-27T20:00:00.000Z');
const MINUTE = 60_000;
const village = (id: number) => ({ id, name: 'Wioska barbarzyńska', x: 480 + id, y: 540 });
const nothing = () => undefined;

describe('nextWake', () => {
  it('looks again when the first troops are back', () => {
    const wake = nextWake({
      now: NOW,
      homecomings: [
        { at: NOW + 40 * MINUTE, village: village(2) },
        { at: NOW + 25 * MINUTE, village: village(1) },
      ],
      attackAt: nothing,
    });

    expect(wake).toEqual({
      at: new Date(NOW + 25 * MINUTE + RETURN_MARGIN_MS),
      reason: 'return',
      village: village(1),
    });
  });

  it('waits a little for troops that come back right after the first', () => {
    const wake = nextWake({
      now: NOW,
      homecomings: [
        { at: NOW + 25 * MINUTE, village: village(1) },
        { at: NOW + 25 * MINUTE + BATCH_MS - 1000, village: village(2) },
        { at: NOW + 25 * MINUTE + BATCH_MS + 1000, village: village(3) },
      ],
      attackAt: nothing,
    });

    expect(wake.at).toEqual(new Date(NOW + 25 * MINUTE + BATCH_MS - 1000 + RETURN_MARGIN_MS));
    expect(wake.village).toEqual(village(1));
  });

  it('looks again sooner when the units left at home could attack before then', () => {
    const wake = nextWake({
      now: NOW,
      homecomings: [{ at: NOW + 40 * MINUTE, village: village(1) }],
      // A known village holds enough for an attack from 12 minutes on.
      attackAt: (at) => (at >= NOW + 12 * MINUTE ? village(5) : undefined),
    });

    expect(wake).toEqual({
      at: new Date(NOW + 3 * LOOKAHEAD_STEP_MS),
      reason: 'lootable',
      village: village(5),
    });
  });

  it('only looks ahead until the troops are back', () => {
    const asked: number[] = [];
    nextWake({
      now: NOW,
      homecomings: [{ at: NOW + 12 * MINUTE, village: village(1) }],
      attackAt: (at) => {
        asked.push(at);
        return undefined;
      },
    });

    expect(asked).toEqual([NOW + 5 * MINUTE, NOW + 10 * MINUTE]);
  });

  it('looks again within the hour when nothing is coming back', () => {
    expect(nextWake({ now: NOW, homecomings: [], attackAt: nothing })).toEqual({
      at: new Date(NOW + HEARTBEAT_MS),
      reason: 'heartbeat',
    });
    // Troops back later than that don't change it.
    expect(
      nextWake({
        now: NOW,
        homecomings: [{ at: NOW + 3 * HEARTBEAT_MS, village: village(1) }],
        attackAt: nothing,
      }).reason,
    ).toBe('heartbeat');
  });

  it('never looks again right away', () => {
    const wake = nextWake({
      now: NOW,
      homecomings: [{ at: NOW + 10_000, village: village(1) }],
      attackAt: nothing,
    });

    expect(wake.at).toEqual(new Date(NOW + MIN_GAP_MS));
    expect(wake.reason).toBe('return');
  });

  it('ignores troops already back', () => {
    const wake = nextWake({
      now: NOW,
      homecomings: [{ at: NOW - MINUTE, village: village(1) }],
      attackAt: nothing,
    });

    expect(wake.reason).toBe('heartbeat');
  });
});

describe('homecomingsOf', () => {
  const command = (details: Partial<Command>): Command => ({
    id: 1,
    type: 'attack',
    villageId: 377,
    target: village(1),
    targetPlayerId: 0,
    departedAt: '2026-11-27T19:00:00.000Z',
    arrivesAt: '2026-11-27T19:30:00.000Z',
    returnsAt: '2026-11-27T20:00:00.000Z',
    units: { light: 5 },
    ...details,
  });

  it('takes when attacks come back and returns arrive, not support', () => {
    expect(
      homecomingsOf([
        command({}),
        command({ type: 'return', arrivesAt: '2026-11-27T20:10:00.000Z', returnsAt: null }),
        command({ type: 'support', arrivesAt: '2026-11-27T20:20:00.000Z', returnsAt: null }),
        command({ returnsAt: null }),
      ]),
    ).toEqual([
      { at: Date.parse('2026-11-27T20:00:00.000Z'), village: village(1) },
      { at: Date.parse('2026-11-27T20:10:00.000Z'), village: village(1) },
    ]);
  });
});
