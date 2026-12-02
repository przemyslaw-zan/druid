import path from 'node:path';
import type { Command, Report, UnitCounts, WorldConfig } from '@druid/shared';
import { describe, expect, it } from 'vitest';
import { useTempDir } from '../../test/helpers';
import type { TreasuryRelic } from '../automation/game-pages';
import { GameStore, type PopulationReading, type RelicFound } from './game-store';
import {
  relicDay,
  relicFindsOf,
  relicHunt,
  relicPopulation,
  relicsFoundOn,
  relicTriesToday,
  RELICS_PER_DAY,
} from './relics';

const CONFIG: WorldConfig = {
  speed: 1,
  unitSpeed: 1,
  church: true,
  relics: true,
  attackRatio: null,
  fakeLimit: 0,
  units: [
    { id: 'spear', speed: 18, carry: 25, attack: 10, pop: 1 },
    { id: 'spy', speed: 9, carry: 0, attack: 0, pop: 2 },
    { id: 'light', speed: 10, carry: 80, attack: 130, pop: 4 },
    { id: 'knight', speed: 10, carry: 100, attack: 150, pop: 10 },
  ],
};
const NOW = new Date('2026-11-30T12:00:00.000Z');
const WARSCHAU = { id: 377, name: 'Warschau', x: 484, y: 542 };
const BARBARIAN = { id: 4762, name: 'Wioska barbarzyńska', x: 480, y: 541 };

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
    name: 'Tandetny topór',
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
  const tries = { count: 3, sinceFind: true };
  const hunt = (commands: Command[]) =>
    relicHunt({ found: 1, population: 746, commands, config: CONFIG, now: NOW, tries });

  it('needs 5% of the population, as the game counts it now', () => {
    expect(hunt([])).toEqual({
      found: 1,
      limit: RELICS_PER_DAY,
      population: 746,
      needed: 38,
      onTheWay: false,
      tries,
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

/** A battle of Warschau's: the report on it. */
function battle(id: number, at: string, sent: UnitCounts, from = WARSCHAU): Report {
  return {
    id,
    at,
    from,
    target: BARBARIAN,
    targetPlayerId: 0,
    sent,
    lost: {},
    defender: { units: {}, lost: {} },
    loot: null,
    spy: null,
  };
}

function relic(id: number, name: string, acquiredAt: string): RelicFound {
  return { id, name, acquiredAt };
}

describe('relicDay', () => {
  // Midnight of 1 December in Poland.
  const START = Date.parse('2026-11-30T23:00:00.000Z');
  // 822 people the evening before: 42 for a chance.
  const reading = (at: string, population: number): PopulationReading => ({
    at: Date.parse(at),
    population,
  });
  const EVENING = new Map([[377, [reading('2026-11-30T22:00:00.000Z', 822)]]]);
  const day = (
    reports: Report[],
    relics: RelicFound[] = [],
    populations: ReadonlyMap<number, readonly PopulationReading[]> = EVENING,
  ) => relicDay({ start: START, relics, reports, populations, config: CONFIG });

  it('counts the battles with a chance up to the find, which starts the count over', () => {
    const reports = [
      // 44, 8 and 44 people: the second had no chance, the third found a relic.
      battle(1, '2026-11-30T23:57:31.120Z', { spy: 1, light: 8, knight: 1 }),
      battle(2, '2026-12-01T00:20:00.000Z', { light: 2 }),
      battle(3, '2026-12-01T00:41:40.476Z', { light: 11 }),
      battle(4, '2026-12-01T08:22:14.000Z', { light: 20 }),
      battle(5, '2026-12-01T08:32:40.000Z', { light: 15, knight: 1 }),
    ];
    const found = relic(21_000, 'Tandetny topór', '2026-12-01T00:41:40.000Z');

    expect(day(reports, [found])).toEqual({
      finds: [{ name: 'Tandetny topór', at: '2026-12-01T00:41:40.476Z', tries: 2 }],
      tries: { count: 2, sinceFind: true },
    });
    // Before it was found: since midnight.
    expect(day(reports.slice(0, 2)).tries).toEqual({ count: 1, sinceFind: false });
    expect(day([]).tries).toEqual({ count: 0, sinceFind: false });
  });

  it('counts the day’s second find from its first', () => {
    const reports = [
      battle(1, '2026-12-01T08:35:33.238Z', { light: 12 }),
      battle(2, '2026-12-01T09:38:18.000Z', { light: 12 }),
      battle(3, '2026-12-01T15:06:24.000Z', { spy: 1, light: 10 }),
      battle(4, '2026-12-01T16:40:57.300Z', { light: 11 }),
    ];
    const relics = [
      relic(1, 'Tandetna włócznia', '2026-12-01T08:35:33.000Z'),
      relic(2, 'Tandetna podkowa', '2026-12-01T16:40:57.000Z'),
    ];

    expect(day(reports, relics)).toEqual({
      finds: [
        { name: 'Tandetna włócznia', at: '2026-12-01T08:35:33.238Z', tries: 1 },
        { name: 'Tandetna podkowa', at: '2026-12-01T16:40:57.300Z', tries: 3 },
      ],
      tries: { count: 0, sinceFind: true },
    });
  });

  it('judges each battle by the population Druid last read before it', () => {
    // 912 people by the morning: 46.
    const grown = new Map([
      [377, [reading('2026-11-30T22:00:00.000Z', 822), reading('2026-12-01T06:00:00.000Z', 912)]],
    ]);
    const reports = [
      battle(1, '2026-12-01T00:41:40.000Z', { light: 11 }),
      battle(2, '2026-12-01T08:00:00.000Z', { light: 11 }),
      battle(3, '2026-12-01T08:30:00.000Z', { light: 12 }),
    ];

    expect(day(reports, [], grown).tries).toEqual({ count: 2, sinceFind: false });
  });

  it('counts the battle that found a relic, whatever its population says', () => {
    // Ten lekkich are 40, short of 42.
    const reports = [battle(1, '2026-12-01T00:41:40.476Z', { light: 10 })];
    const found = relic(21_000, 'Tandetny topór', '2026-12-01T00:41:40.000Z');

    expect(day(reports, [found]).finds).toEqual([
      { name: 'Tandetny topór', at: '2026-12-01T00:41:40.476Z', tries: 1 },
    ]);
  });

  it('finds a relic in the battle within its second, rather than a nearer one before it', () => {
    const reports = [
      battle(1, '2026-12-01T00:41:39.950Z', { light: 11 }),
      battle(2, '2026-12-01T00:41:40.600Z', { light: 11 }),
    ];
    const found = relic(21_000, 'Tandetny topór', '2026-12-01T00:41:40.000Z');

    expect(day(reports, [found]).finds).toEqual([
      { name: 'Tandetny topór', at: '2026-12-01T00:41:40.600Z', tries: 2 },
    ]);
  });

  it('leaves out a relic none of the attacks found, which doesn’t start the count over', () => {
    const reports = [
      battle(1, '2026-12-01T00:41:40.000Z', { light: 11 }),
      battle(2, '2026-12-01T08:30:00.000Z', { light: 12 }),
    ];
    // Made of three in the morning: no battle then.
    const made = relic(21_000, 'Solidny kilof', '2026-12-01T07:00:00.000Z');

    expect(day(reports, [made])).toEqual({ finds: [], tries: { count: 2, sinceFind: false } });
  });

  it('can’t count before Druid first read the village’s population', () => {
    const later = new Map([[377, [reading('2026-12-01T05:00:00.000Z', 822)]]]);
    const reports = [
      battle(1, '2026-12-01T00:41:40.000Z', { light: 11 }),
      battle(2, '2026-12-01T08:30:00.476Z', { light: 12 }),
    ];
    const found = relic(21_000, 'Tandetny topór', '2026-12-01T08:30:00.000Z');

    expect(day(reports, [], later).tries).toBeNull();
    // The find can't be counted; what came after it can.
    expect(day(reports, [found], later)).toEqual({
      finds: [{ name: 'Tandetny topór', at: '2026-12-01T08:30:00.476Z', tries: null }],
      tries: { count: 0, sinceFind: true },
    });
    // Nor can a village never read, even with the others known.
    const other = { ...WARSCHAU, id: 378 };
    const both = [...reports, battle(3, '2026-12-01T09:00:00.000Z', { light: 30 }, other)];
    expect(day(both, [found], later).tries).toBeNull();
  });
});

describe('relicFindsOf and relicTriesToday', () => {
  const tempDir = useTempDir();

  it('count each day from its midnight, from what the world’s store has', () => {
    const store = new GameStore(path.join(tempDir(), 'pl236.sqlite'));
    store.saveWorldConfig(CONFIG, NOW);
    store.saveRead('Gracz_1', 7, NOW);
    // 822 people: 42 for a chance.
    store.saveVillage(7, {
      village: WARSCHAU,
      home: {},
      faith: true,
      population: 822,
      points: null,
      readAt: '2026-11-29T12:00:00.000Z',
    });
    const reports = [
      // 30 November in Poland.
      battle(1, '2026-11-30T08:35:33.238Z', { light: 12 }),
      battle(2, '2026-11-30T15:06:24.000Z', { light: 11 }),
      battle(3, '2026-11-30T16:40:57.300Z', { light: 11 }),
      // 1 December.
      battle(4, '2026-11-30T23:57:31.120Z', { light: 11 }),
      battle(5, '2026-12-01T00:41:40.476Z', { light: 11 }),
      battle(6, '2026-12-01T09:00:00.000Z', { light: 12 }),
    ];
    for (const report of reports) store.saveReport(report, NOW);
    store.saveRelicFinds('Gracz_1', [
      relic(1, 'Tandetna włócznia', '2026-11-30T08:35:33.000Z'),
      relic(2, 'Tandetna podkowa', '2026-11-30T16:40:57.000Z'),
      relic(3, 'Tandetny topór', '2026-12-01T00:41:40.000Z'),
    ]);
    const december = { name: 'Tandetny topór', at: '2026-12-01T00:41:40.476Z', tries: 2 };

    expect(relicFindsOf(store, 'Gracz_1', 0)).toEqual([
      december,
      { name: 'Tandetna podkowa', at: '2026-11-30T16:40:57.300Z', tries: 2 },
      { name: 'Tandetna włócznia', at: '2026-11-30T08:35:33.238Z', tries: 1 },
    ]);
    expect(relicFindsOf(store, 'Gracz_1', Date.parse('2026-11-30T23:00:00.000Z'))).toEqual([
      december,
    ]);
    expect(relicFindsOf(store, 'Gracz_2', 0)).toEqual([]);
    expect(relicTriesToday(store, 'Gracz_1', new Date('2026-12-01T10:00:00.000Z'))).toEqual({
      count: 1,
      sinceFind: true,
    });
    // A day with nothing found yet counts from midnight.
    expect(relicTriesToday(store, 'Gracz_1', new Date('2026-12-02T10:00:00.000Z'))).toEqual({
      count: 0,
      sinceFind: false,
    });
    store.close();
  });

  it('count nothing for an account whose game hasn’t been read', () => {
    const store = new GameStore(path.join(tempDir(), 'pl236.sqlite'));

    expect(relicFindsOf(store, 'Gracz_1', 0)).toEqual([]);
    expect(relicTriesToday(store, 'Gracz_1', NOW)).toBeNull();
    store.close();
  });
});
