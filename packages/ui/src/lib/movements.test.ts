import type { Command } from '@druid/shared';
import { describe, expect, it } from 'vitest';
import { arrowPoints, movementKind, movementNear, movementsAt, onScreen } from './movements';

const HOMES = new Map([[377, { x: 484, y: 542 }]]);
const MINUTE = 60_000;
const T0 = Date.parse('2026-11-28T10:00:00.000Z');

function command(details: Partial<Command> = {}): Command {
  return {
    id: 1,
    type: 'attack',
    villageId: 377,
    target: { id: 4762, name: 'Wioska barbarzyńska', x: 480, y: 542 },
    targetPlayerId: 0,
    departedAt: new Date(T0).toISOString(),
    arrivesAt: new Date(T0 + 40 * MINUTE).toISOString(),
    returnsAt: new Date(T0 + 80 * MINUTE).toISOString(),
    units: { light: 2, spy: 1 },
    ...details,
  };
}

describe('movementsAt', () => {
  it('moves an attack out to its target at the pace the times give', () => {
    const [mark] = movementsAt([command()], HOMES, T0 + 10 * MINUTE);

    expect(mark).toMatchObject({
      heading: 'out',
      home: { x: 484, y: 542 },
      away: { x: 480, y: 542 },
      at: { x: 483, y: 542 },
      arrivesAt: T0 + 40 * MINUTE,
    });
  });

  it('brings it back home once it has arrived, until it returns', () => {
    const [mark] = movementsAt([command()], HOMES, T0 + 50 * MINUTE);

    expect(mark).toMatchObject({ heading: 'back', at: { x: 481, y: 542 } });
    expect(mark?.arrivesAt).toBe(T0 + 80 * MINUTE);
    expect(movementsAt([command()], HOMES, T0 + 80 * MINUTE)).toEqual([]);
    expect(movementsAt([command()], HOMES, T0 - MINUTE)).toEqual([]);
  });

  it('takes the way back as long as the way there when the return isn’t known', () => {
    const [mark] = movementsAt([command({ returnsAt: null })], HOMES, T0 + 60 * MINUTE);

    expect(mark).toMatchObject({ heading: 'back', at: { x: 482, y: 542 } });
  });

  it('moves a return home, and leaves out other movements and other villages’', () => {
    const back = command({
      type: 'return',
      departedAt: new Date(T0).toISOString(),
      arrivesAt: new Date(T0 + 20 * MINUTE).toISOString(),
      returnsAt: null,
    });

    expect(movementsAt([back], HOMES, T0 + 5 * MINUTE)).toEqual([
      expect.objectContaining({ heading: 'back', at: { x: 481, y: 542 } }),
    ]);
    expect(movementsAt([command({ type: 'support' })], HOMES, T0 + MINUTE)).toEqual([]);
    expect(movementsAt([command({ villageId: 999 })], HOMES, T0 + MINUTE)).toEqual([]);
  });
});

describe('finding an arrow under the pointer', () => {
  const view = { x: 0, y: 0, k: 10 };

  it('finds the nearest arrow within a few pixels of the pointer', () => {
    const marks = movementsAt(
      [command(), command({ id: 2, target: { id: 5, name: 'W', x: 484, y: 546 } })],
      HOMES,
      T0 + 20 * MINUTE,
    );
    // The first is halfway to (480|542): the middle of (482|542) is at 4825 × 5425 px.
    expect(onScreen(marks[0]!.at, view)).toEqual({ x: 4825, y: 5425 });

    expect(movementNear(marks, view, 4830, 5428)?.command.id).toBe(1);
    expect(movementNear(marks, view, 4845, 5425)).toBeUndefined();
  });
});

describe('movementKind', () => {
  it('tells scouts alone from attacks, as the game’s report colours do', () => {
    expect(movementKind({ units: { spy: 3 } })).toBe('scout');
    expect(movementKind({ units: { spy: 1, light: 2 } })).toBe('attack');
    expect(movementKind({ units: { spy: 1, light: 0 } })).toBe('scout');
    expect(movementKind({ units: {} })).toBe('attack');
  });
});

describe('arrowPoints', () => {
  it('points the tip along the way the troops go', () => {
    const [tip, left, right] = arrowPoints({ x: 100, y: 100 }, { x: -4, y: 0 }, 20);

    expect(tip).toEqual({ x: 89, y: 100 });
    expect(left.x).toBeCloseTo(109);
    expect(right.x).toBeCloseTo(109);
    expect(Math.abs(left.y - right.y)).toBeCloseTo(18);
  });
});
