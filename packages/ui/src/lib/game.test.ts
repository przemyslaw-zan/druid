import { createTranslator, type Command } from '@druid/shared';
import { describe, expect, it } from 'vitest';
import { commandText, countdown, resourceList, unitList, unitOrder, unitsAway } from './game';

const { t } = createTranslator('pl');

function command(details: Partial<Command>): Command {
  return {
    id: 1,
    type: 'attack',
    villageId: 377,
    target: { id: 4762, name: 'Wioska barbarzyńska', x: 480, y: 541 },
    targetPlayerId: 0,
    departedAt: '2026-11-27T13:56:25.000Z',
    arrivesAt: '2026-11-27T15:27:07.472Z',
    returnsAt: null,
    units: {},
    ...details,
  };
}

describe('unitOrder', () => {
  it('follows the world’s settings, leaving out the militia', () => {
    const config = {
      speed: 1,
      unitSpeed: 1,
      church: true,
      relics: false,
      attackRatio: null,
      fakeLimit: 0,
      units: [
        { id: 'sword', speed: 22, carry: 15, attack: 25, pop: 1 },
        { id: 'spear', speed: 18, carry: 25, attack: 10, pop: 1 },
        { id: 'militia', speed: 0.02, carry: 0, attack: 0, pop: 0 },
      ],
    };

    expect(unitOrder(config)).toEqual(['sword', 'spear']);
    expect(unitOrder(null).slice(0, 3)).toEqual(['spear', 'sword', 'axe']);
  });
});

describe('unitList', () => {
  it('names the units in the game’s order, skipping none and any unknown last', () => {
    expect(unitList({ light: 5, spear: 10, axe: 0, catapult_x: 1 }, unitOrder(null), t)).toBe(
      'Pikinier 10, Lekki kawalerzysta 5, catapult_x 1',
    );
  });
});

describe('unitsAway', () => {
  it('adds up the units out of one village', () => {
    const commands = [
      command({ units: { spear: 10, spy: 1 } }),
      command({ id: 2, type: 'return', units: { spear: 5, light: 5 } }),
      command({ id: 3, villageId: 400, units: { spear: 99 } }),
    ];

    expect(unitsAway(commands, 377)).toEqual({ spear: 15, spy: 1, light: 5 });
  });
});

describe('commandText', () => {
  it('says where the troops are going or coming back from', () => {
    expect(commandText(command({}), t)).toBe('Atak na Wioska barbarzyńska (480|541)');
    expect(commandText(command({ type: 'return' }), t)).toBe(
      'Powrót z Wioska barbarzyńska (480|541)',
    );
    expect(commandText(command({ type: 'support' }), t)).toBe(
      'Pomoc dla Wioska barbarzyńska (480|541)',
    );
    expect(commandText(command({ type: 'other' }), t)).toBe('other: Wioska barbarzyńska (480|541)');
  });
});

describe('countdown', () => {
  it('counts down like the game, hours first', () => {
    expect(countdown(3_909_000)).toBe('1:05:09');
    expect(countdown(999)).toBe('0:00:00');
    expect(countdown(-5_000)).toBe('0:00:00');
  });
});

describe('resourceList', () => {
  it('names wood, clay and iron', () => {
    expect(resourceList({ wood: 2, stone: 13, iron: 2 }, t)).toBe('Drewno 2 · Glina 13 · Żelazo 2');
  });
});
