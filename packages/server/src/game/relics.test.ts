import type { Command, UnitCounts, WorldConfig } from '@druid/shared';
import { describe, expect, it } from 'vitest';
import type { TreasuryRelic } from '../automation/game-pages';
import { relicHunt, relicPopulation, relicsFoundOn, RELICS_PER_DAY } from './relics';

const CONFIG: WorldConfig = {
  speed: 1,
  unitSpeed: 1,
  church: true,
  relics: true,
  attackRatio: null,
  fakeLimit: 0,
  units: [
    { id: 'spear', speed: 18, carry: 25, attack: 10, pop: 1 },
    { id: 'light', speed: 10, carry: 80, attack: 130, pop: 4 },
    { id: 'knight', speed: 10, carry: 100, attack: 150, pop: 10 },
  ],
};
const NOW = new Date('2026-11-30T12:00:00.000Z');

describe('relicPopulation', () => {
  it('is 5% of the village’s population, rounded up', () => {
    expect(relicPopulation(746)).toBe(38);
    expect(relicPopulation(760)).toBe(38);
    expect(relicPopulation(761)).toBe(39);
  });
});

describe('relicsFoundOn', () => {
  const relic = (id: number, acquiredAt: string, details: Partial<TreasuryRelic> = {}) => ({
    id,
    acquiredAt,
    discoveredBy: 7,
    waiting: false,
    ...details,
  });

  it('counts the relics the player found on a Polish day', () => {
    const relics = [
      // 23:59 on 29 November in Poland, and a minute past midnight.
      relic(1, '2026-11-29T22:59:00.000Z'),
      relic(2, '2026-11-29T23:01:00.000Z'),
      relic(3, '2026-11-30T08:35:33.000Z'),
      // Taken with a conquered village: found by someone else, or waiting there.
      relic(4, '2026-11-30T09:00:00.000Z', { discoveredBy: 9 }),
      relic(5, '2026-11-30T10:00:00.000Z', { waiting: true }),
    ];

    expect(relicsFoundOn(relics, 7, '2026-11-30')).toBe(2);
    expect(relicsFoundOn(relics, 7, '2026-11-29')).toBe(1);
  });
});

describe('relicHunt', () => {
  const attack = (inMinutes: number, units: UnitCounts): Command => ({
    id: inMinutes + 100,
    type: 'attack',
    villageId: 377,
    target: { id: 1, name: 'Wioska barbarzyńska', x: 485, y: 542 },
    targetPlayerId: 0,
    departedAt: NOW.toISOString(),
    arrivesAt: new Date(NOW.getTime() + inMinutes * 60_000).toISOString(),
    returnsAt: null,
    units,
  });
  const hunt = (commands: Command[]) =>
    relicHunt({ found: 1, population: 746, commands, config: CONFIG, now: NOW });

  it('needs 5% of the population, as the game counts it now', () => {
    expect(hunt([])).toEqual({
      found: 1,
      limit: RELICS_PER_DAY,
      population: 746,
      needed: 38,
      onTheWay: false,
    });
  });

  it('waits while an attack that big is on its way, until it has fought', () => {
    // Ten lekkich are 40; the rycerz and seven lekkich 38.
    expect(hunt([attack(20, { light: 10 })]).onTheWay).toBe(true);
    expect(hunt([attack(20, { knight: 1, light: 7 })]).onTheWay).toBe(true);
    // Nine are too few, and one that has fought already doesn't count.
    expect(hunt([attack(20, { light: 9 }), attack(-5, { light: 20 })]).onTheWay).toBe(false);
  });
});
