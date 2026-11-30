import type { Attempt, FarmDay, Report, UnitCounts, WorldConfig } from '@druid/shared';
import { describe, expect, it } from 'vitest';
import { farmDays } from './farm-stats';
import { stoppedSample, type FarmSample } from './game-store';

const CONFIG: WorldConfig = {
  speed: 1,
  unitSpeed: 1,
  church: false,
  relics: false,
  attackRatio: null,
  fakeLimit: 0,
  units: [
    { id: 'spear', speed: 18, carry: 25, attack: 10, pop: 1 },
    { id: 'spy', speed: 9, carry: 0, attack: 0, pop: 2 },
    { id: 'light', speed: 10, carry: 80, attack: 130, pop: 4 },
  ],
};
const WARSCHAU = { id: 377, name: 'Warschau', x: 484, y: 542 };
const BARBARIAN = { id: 4762, name: 'Wioska barbarzyńska', x: 480, y: 541 };

let ids = 0;

function attempt(
  at: string,
  returnsAt: string | null,
  units: UnitCounts,
  report: { id: number; at: string; carried: number; capacity: number } | null = null,
  outcome: Attempt['outcome'] = 'sent',
): Attempt {
  return {
    id: ++ids,
    runId: '20261127-150000-abcd',
    username: 'Gracz_1',
    outcome,
    reason: null,
    at,
    villageId: WARSCHAU.id,
    attack: {
      group: 'fast',
      village: BARBARIAN,
      playerId: 0,
      distance: 4.1,
      firstVisit: false,
      wall: 0,
      buildingsKnown: true,
      expected: 114,
      units,
      capacity: 160,
      arrivesAt: at,
      returnsAt: returnsAt ?? at,
      score: 51.8,
    },
    confirmation: null,
    commandId: outcome === 'sent' ? 9000 + ids : null,
    arrivesAt: at,
    returnsAt,
    report: report && { ...report, lost: {} },
  };
}

function report(id: number, at: string, carried: number | null): Report {
  return {
    id,
    at,
    from: WARSCHAU,
    target: BARBARIAN,
    targetPlayerId: 0,
    sent: { light: 2, spy: 1 },
    lost: {},
    defender: null,
    loot:
      carried === null
        ? null
        : { resources: { wood: carried, stone: 0, iron: 0 }, carried, capacity: 160 },
    spy: null,
  };
}

function sample(at: string, allotted: UnitCounts): FarmSample {
  return { at: Date.parse(at), allotted, out: {} };
}

function day(date: string, details: Partial<FarmDay> = {}): FarmDay {
  return {
    date,
    loot: { druid: 0, manual: 0 },
    attacks: 0,
    carried: 0,
    capacity: 0,
    runningHours: 0,
    farmingHours: 0,
    allottedHours: 0,
    ...details,
  };
}

const NOW = Date.parse('2026-11-28T12:00:00.000Z'); // 13:00 in Poland

describe('farmDays', () => {
  it('has nothing to show before anything happened', () => {
    expect(farmDays({ reports: [], attempts: [], samples: [], config: CONFIG, now: NOW })).toEqual(
      [],
    );
  });

  it('counts loot on the Polish day of each battle, Druid’s apart from the player’s own', () => {
    const late = attempt(
      '2026-11-27T22:30:00.000Z',
      '2026-11-27T23:50:00.000Z',
      { light: 2 },
      {
        id: 11,
        // 00:10 in Poland: the next day there.
        at: '2026-11-27T23:10:00.000Z',
        carried: 150,
        capacity: 160,
      },
    );
    const early = attempt(
      '2026-11-27T10:00:00.000Z',
      '2026-11-27T11:00:00.000Z',
      { light: 2 },
      {
        id: 12,
        at: '2026-11-27T10:30:00.000Z',
        carried: 100,
        capacity: 200,
      },
    );
    const attempts = [
      early,
      late,
      attempt('2026-11-28T11:00:00.000Z', '2026-11-28T13:00:00.000Z', { light: 2 }),
      attempt('2026-11-28T11:00:00.000Z', null, { light: 2 }, null, 'dry'),
    ];
    const reports = [
      report(12, '2026-11-27T10:30:00.000Z', 100),
      report(11, '2026-11-27T23:10:00.000Z', 150),
      report(13, '2026-11-28T08:00:00.000Z', 70),
      // Scouting only.
      report(14, '2026-11-28T09:00:00.000Z', null),
    ];

    const days = farmDays({ reports, attempts, samples: [], config: null, now: NOW });

    expect(days).toEqual([
      day('2026-11-27', {
        loot: { druid: 100, manual: 0 },
        attacks: 1,
        carried: 100,
        capacity: 200,
      }),
      day('2026-11-28', {
        loot: { druid: 150, manual: 70 },
        attacks: 1,
        carried: 150,
        capacity: 160,
      }),
    ]);
  });

  it('counts no attack for a lone scout on frontier duty: it brings news, not loot', () => {
    const sent = attempt(
      '2026-11-28T08:00:00.000Z',
      '2026-11-28T09:00:00.000Z',
      { spy: 1 },
      { id: 21, at: '2026-11-28T08:30:00.000Z', carried: 0, capacity: 0 },
    );
    const scout: Attempt = {
      ...sent,
      attack: { ...sent.attack, kind: 'scout', expected: 0, capacity: 0 },
    };
    const reports = [report(21, '2026-11-28T08:30:00.000Z', null)];

    expect(farmDays({ reports, attempts: [scout], samples: [], config: null, now: NOW })).toEqual([
      day('2026-11-28'),
    ]);
  });

  it('goes from the first day with anything up to today, at most the last days', () => {
    const reports = [report(1, '2026-11-25T08:00:00.000Z', 50)];

    expect(
      farmDays({ reports, attempts: [], samples: [], config: CONFIG, now: NOW }).map(
        (stats) => stats.date,
      ),
    ).toEqual(['2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28']);

    const old = [report(1, '2026-09-01T08:00:00.000Z', 50)];
    const month = farmDays({ reports: old, attempts: [], samples: [], config: CONFIG, now: NOW });
    expect(month).toHaveLength(30);
    expect(month[0]?.date).toBe('2026-10-30');
    expect(month.at(-1)?.date).toBe('2026-11-28');
    // Loot from before the first day shown isn't anywhere.
    expect(month.every((stats) => stats.loot.manual === 0)).toBe(true);
    expect(
      farmDays({ reports: old, attempts: [], samples: [], config: CONFIG, now: NOW, days: 3 }),
    ).toHaveLength(3);
  });

  it('sets the carrying capacity out on attacks against all the loop could use, while it ran', () => {
    const samples = [
      sample('2026-11-28T08:00:00.000Z', { light: 10, spy: 2 }),
      sample('2026-11-28T08:30:00.000Z', { light: 10, spy: 2 }),
      // Paused at 09:00: the hour after doesn't count.
      stoppedSample(new Date('2026-11-28T09:00:00.000Z')),
    ];
    const attempts = [
      // 5 light (400) out from 08:00 until 08:45.
      attempt('2026-11-28T08:00:00.000Z', '2026-11-28T08:45:00.000Z', { light: 5, spy: 1 }),
      // Out while paused: not the loop's time.
      attempt('2026-11-28T08:59:00.000Z', '2026-11-28T10:00:00.000Z', { light: 3 }),
    ];

    const [today] = farmDays({ reports: [], attempts, samples, config: CONFIG, now: NOW });

    expect(today).toMatchObject({
      date: '2026-11-28',
      runningHours: 1,
      // 800 carry for an hour.
      allottedHours: 800,
      // 400 for 3/4 h, then 240 for the minute before the pause.
      farmingHours: 304,
    });
  });

  it('takes the loop as off over a gap too long, and runs the last sample on until now', () => {
    const samples = [
      sample('2026-11-28T08:00:00.000Z', { spear: 40 }),
      // Two hours later: it wasn't running in between.
      sample('2026-11-28T10:00:00.000Z', { spear: 40 }),
      sample('2026-11-28T11:30:00.000Z', { spear: 40 }),
    ];
    const attempts = [
      attempt('2026-11-28T08:00:00.000Z', '2026-11-28T09:00:00.000Z', { spear: 40 }),
      attempt('2026-11-28T11:30:00.000Z', '2026-11-28T13:30:00.000Z', { spear: 20 }),
    ];

    const [today] = farmDays({ reports: [], attempts, samples, config: CONFIG, now: NOW });

    // 11:30 until now, at noon; nothing from 10:00, an hour and a half before the next.
    expect(today).toMatchObject({ runningHours: 0.5, allottedHours: 500, farmingHours: 250 });
  });

  it('splits the time at Polish midnight', () => {
    const samples = [
      // 23:30 and 00:30 in Poland.
      sample('2026-11-27T22:30:00.000Z', { light: 1 }),
      sample('2026-11-27T23:30:00.000Z', { light: 1 }),
      stoppedSample(new Date('2026-11-28T00:00:00.000Z')),
    ];
    const attempts = [
      attempt('2026-11-27T22:30:00.000Z', '2026-11-27T23:45:00.000Z', { light: 1 }),
    ];

    const days = farmDays({ reports: [], attempts, samples, config: CONFIG, now: NOW });

    expect(
      days.map(({ date, runningHours, allottedHours, farmingHours }) => ({
        date,
        runningHours,
        allottedHours,
        farmingHours,
      })),
    ).toEqual([
      { date: '2026-11-27', runningHours: 0.5, allottedHours: 40, farmingHours: 40 },
      { date: '2026-11-28', runningHours: 1, allottedHours: 80, farmingHours: 60 },
    ]);
  });

  it('counts no time without the world’s settings, which give the units’ carry', () => {
    const samples = [sample('2026-11-28T11:00:00.000Z', { light: 1 })];

    const [today] = farmDays({ reports: [], attempts: [], samples, config: null, now: NOW });

    expect(today).toEqual(day('2026-11-28'));
  });
});
