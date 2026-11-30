import { describe, expect, it } from 'vitest';
import type { Command, UnitCounts } from '@druid/shared';
import { farmingUnits, returningUnits } from './farming';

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
