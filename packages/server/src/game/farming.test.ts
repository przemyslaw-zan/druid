import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  defaultSettings,
  type Command,
  type Report,
  type UnitCounts,
  type WorldConfig,
} from '@druid/shared';
import { useTempDir } from '../../test/helpers';
import { MapStore } from '../map/map-store';
import { farmingUnits, farmSituation, returningUnits } from './farming';
import { GameStore } from './game-store';
import { farmPlan } from './plan';

describe('farmingUnits', () => {
  const home = { spear: 28, sword: 25, spy: 4, light: 13, knight: 1 };

  it('lets every unit farm when there are no limits', () => {
    expect(farmingUnits(home, { light: 5 }, {}, {})).toEqual({ home, away: { light: 5 } });
  });

  it('keeps each limited unit within its limit, counting what is out farming already', () => {
    expect(farmingUnits(home, { light: 5 }, { light: 8, spear: 0 }, { light: 5 })).toEqual({
      home: { sword: 25, spy: 4, light: 3, knight: 1 },
      // For ranking while they are out: the rest of the limit.
      away: { light: 5 },
    });
  });

  it('sends none of a unit whose limit is already out', () => {
    expect(farmingUnits({ light: 13 }, { light: 10 }, { light: 10 }, { light: 10 })).toEqual({
      home: {},
      away: { light: 10 },
    });
  });

  it('takes a percent of all the village has, at home and out, to the nearest unit', () => {
    // 13 lekkich at home and 5 out: half of the 18 is 9, of which 5 are out farming.
    expect(
      farmingUnits(
        { light: 13, spear: 28 },
        { light: 5 },
        { light: { percent: 50 } },
        { light: 5 },
      ),
    ).toEqual({ home: { light: 4, spear: 28 }, away: { light: 5 } });
    // 10% of 28 pikinierzy is 2.8: three.
    expect(farmingUnits({ spear: 28 }, {}, { spear: { percent: 10 } }, {}).home).toEqual({
      spear: 3,
    });
    expect(farmingUnits({ knight: 1 }, {}, { knight: { percent: 0 } }, {}).home).toEqual({});
  });

  it('takes a limit above what the village has as all of it', () => {
    expect(farmingUnits({ light: 3 }, {}, { light: 50 }, {})).toEqual({
      home: { light: 3 },
      away: {},
    });
  });
});

describe('returningUnits', () => {
  const command = (
    type: string,
    arrivesAt: string,
    returnsAt: string | null,
    units: UnitCounts,
  ): Command => ({
    id: 1,
    type,
    villageId: 377,
    target: { id: 4762, name: 'Wioska barbarzyńska', x: 480, y: 541 },
    targetPlayerId: 0,
    departedAt: '2026-11-30T12:00:00.000Z',
    arrivesAt,
    returnsAt,
    units,
  });

  it('knows when an attack’s units are back, and a return’s', () => {
    expect(
      returningUnits([
        command('attack', '2026-11-30T12:20:00.000Z', '2026-11-30T12:40:00.000Z', { light: 2 }),
        command('return', '2026-11-30T12:30:00.000Z', null, { spear: 5 }),
        // Not known yet, and not coming back.
        command('attack', '2026-11-30T12:20:00.000Z', null, { light: 1 }),
        command('support', '2026-11-30T12:20:00.000Z', null, { sword: 9 }),
      ]),
    ).toEqual([
      { at: Date.parse('2026-11-30T12:40:00.000Z'), units: { light: 2 } },
      { at: Date.parse('2026-11-30T12:30:00.000Z'), units: { spear: 5 } },
    ]);
  });
});

describe('farmSituation', () => {
  const tempDir = useTempDir();
  const NOW = new Date('2026-12-02T12:00:00.000Z');
  const WARSCHAU = { id: 377, name: 'Warschau', x: 484, y: 542 };
  const TARGET = { id: 4168, name: 'Wioska barbarzyńska', x: 483, y: 542 };
  const CONFIG: WorldConfig = {
    speed: 1,
    unitSpeed: 1,
    church: false,
    relics: false,
    attackRatio: null,
    fakeLimit: 0,
    units: [
      { id: 'spy', speed: 9, carry: 0, attack: 0, pop: 2 },
      { id: 'light', speed: 10, carry: 80, attack: 130, pop: 4 },
    ],
  };
  const seconds = (iso: string) => Date.parse(iso) / 1000;

  function scouted(at: string): Report {
    return {
      id: 1,
      at,
      from: WARSCHAU,
      target: TARGET,
      targetPlayerId: 0,
      sent: { spy: 1 },
      lost: {},
      defender: { units: {}, lost: {} },
      loot: null,
      spy: {
        resources: { wood: 300, stone: 300, iron: 300 },
        buildings: { wood: 2, stone: 2, iron: 2, storage: 3, hide: 1 },
        unitsAway: {},
      },
    };
  }

  /** The account's game and the world's map: the target had 40 points, then 48 at 11:00. */
  function stores() {
    const store = new GameStore(path.join(tempDir(), 'game.sqlite'));
    const map = new MapStore(path.join(tempDir(), 'map.sqlite'));
    store.saveWorldConfig(CONFIG, NOW);
    store.saveRead('Gracz_1', 7, NOW);
    store.saveVillage(7, {
      village: WARSCHAU,
      home: { light: 10, spy: 2 },
      faith: true,
      population: null,
      points: null,
      readAt: NOW.toISOString(),
    });
    const own = { ...WARSCHAU, playerId: 7, points: 328 };
    const target = { ...TARGET, playerId: 0 };
    map.applyVillages([own, { ...target, points: 40 }], seconds('2026-12-02T09:00:00Z'), 0);
    map.applyVillages([own, { ...target, points: 48 }], seconds('2026-12-02T11:00:00Z'), 0);
    return { store, map };
  }

  const situationOf = (store: GameStore, map: MapStore) =>
    farmSituation({
      store,
      map,
      username: 'Gracz_1',
      settings: defaultSettings().farming,
      now: NOW,
    })!;

  it('knows the points a village had on the map when a scout saw its buildings', () => {
    const { store, map } = stores();
    store.saveReport(scouted('2026-12-02T10:30:00.000Z'), NOW);

    const situation = situationOf(store, map);

    expect(situation.inputs.seenPoints).toEqual(new Map([[TARGET.id, 40]]));
    // It has built something since: a scout goes, and no raid until it reports.
    expect(farmPlan(situation.inputs).attacks.map((attack) => attack.kind ?? 'raid')).toEqual([
      'scout',
    ]);
    store.close();
    map.close();
  });

  it('raids it once a scout has seen it as it is now', () => {
    const { store, map } = stores();
    store.saveReport(scouted('2026-12-02T11:30:00.000Z'), NOW);

    const situation = situationOf(store, map);

    expect(situation.inputs.seenPoints).toEqual(new Map([[TARGET.id, 48]]));
    expect(farmPlan(situation.inputs).attacks.map((attack) => attack.kind ?? 'raid')).toEqual([
      'raid',
    ]);
    store.close();
    map.close();
  });
});
