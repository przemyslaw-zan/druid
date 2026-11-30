import type { Report } from '@druid/shared';
import { describe, expect, it } from 'vitest';
import {
  balanceAt,
  confidenceAfter,
  DEFAULT_HALF_LIFE_HOURS,
  exclusionOf,
  expectationAt,
  hiddenAmount,
  hourlyProduction,
  measureFirstVisits,
  measureHalfLife,
  readHistories,
  storageCapacity,
  total,
  typicalBuildings,
  withReport,
  type Comparison,
  type EstimateContext,
} from './estimate';

const HOUR = 3_600_000;
const HOME = { id: 377, name: 'Warschau', x: 484, y: 542 };
const VILLAGE = { id: 204, name: 'Wioska barbarzyńska', x: 483, y: 542 };
const CONTEXT: EstimateContext = {
  worldSpeed: 1,
  typicalBuildings: { wood: 1, stone: 1, iron: 1, storage: 1, hide: 1 },
};

function report(details: Partial<Report> & { id: number; at: string }): Report {
  return {
    from: HOME,
    target: VILLAGE,
    targetPlayerId: 0,
    sent: { spear: 10, sword: 5 },
    lost: {},
    defender: { units: {}, lost: {} },
    loot: null,
    spy: null,
    ...details,
  };
}

const loot = (wood: number, stone: number, iron: number, capacity: number) => ({
  resources: { wood, stone, iron },
  carried: wood + stone + iron,
  capacity,
});

describe('the game’s tables', () => {
  it('produces 30 an hour at level 1, 16% more a level, and 5 without the building', () => {
    expect([0, 1, 2, 3, 10].map((level) => hourlyProduction(level))).toEqual([5, 30, 35, 41, 117]);
    expect(hourlyProduction(1, 2)).toBe(60);
  });

  it('stores and hides as much as the spichlerz and schowek of each level', () => {
    expect([1, 2, 3].map(storageCapacity)).toEqual([1000, 1229, 1512]);
    expect([0, 1, 2, 3].map(hiddenAmount)).toEqual([0, 150, 200, 267]);
  });
});

describe('a village’s history', () => {
  const T0 = '2026-11-27T10:00:00.000Z';

  it('knows what was left from a scout', () => {
    const history = withReport(
      undefined,
      report({
        id: 1,
        at: T0,
        spy: {
          resources: { wood: 73, stone: 15, iron: 15 },
          buildings: { wood: 1 },
          unitsAway: {},
        },
      }),
    );

    expect(history.anchor).toEqual({
      at: Date.parse(T0),
      resources: { wood: 73, stone: 15, iron: 15 },
    });
    expect(history.buildings).toEqual({ wood: 1, stone: 0, iron: 0, storage: 1, hide: 0 });
  });

  it('knows a haul below capacity emptied the village, even without a scout', () => {
    const history = withReport(undefined, report({ id: 1, at: T0, loot: loot(30, 10, 5, 325) }));

    expect(history.anchor?.resources).toEqual({ wood: 0, stone: 0, iron: 0 });
  });

  it('keeps counting from what was known through full hauls without a scout', () => {
    const emptied = withReport(undefined, report({ id: 1, at: T0, loot: loot(30, 10, 5, 325) }));
    const later = '2026-11-27T13:00:00.000Z';

    const history = withReport(
      emptied,
      report({ id: 2, at: later, loot: loot(200, 100, 25, 325) }),
    );

    expect(history.anchor?.at).toBe(Date.parse(T0));
    expect(history.hauls).toEqual([
      { at: Date.parse(later), resources: { wood: 200, stone: 100, iron: 25 } },
    ]);
  });

  it('knows nothing from full hauls alone', () => {
    const history = withReport(undefined, report({ id: 1, at: T0, loot: loot(200, 100, 25, 325) }));

    expect(history.anchor).toBeUndefined();
    expect(balanceAt(history, CONTEXT, Date.parse(T0) + HOUR)).toBeUndefined();
  });

  it('finds the reasons to leave a village alone in its newest report', () => {
    const at = T0;
    const withWall = (wall: number) =>
      withReport(
        undefined,
        report({ id: 1, at, spy: { resources: null, buildings: { wall }, unitsAway: null } }),
      );
    expect(exclusionOf(withReport(undefined, report({ id: 1, at, lost: { spear: 2 } })))).toBe(
      'losses',
    );
    expect(
      exclusionOf(
        withReport(undefined, report({ id: 1, at, defender: { units: { spear: 5 }, lost: {} } })),
      ),
    ).toBe('defenders');
    // A wall only calls for a stronger attack, unless it is higher than the walls known.
    expect(exclusionOf(withWall(2))).toBeNull();
    expect(exclusionOf(withWall(6))).toBe('wall');
    expect(exclusionOf(withReport(undefined, report({ id: 1, at })))).toBeNull();
  });

  it('farms on after losses to a wall its scouts saw for the first time, sized to it', () => {
    const later = '2026-11-27T12:00:00.000Z';
    const sight = (wall: number) => ({ resources: null, buildings: { wall }, unitsAway: null });
    const lostTo = (wall: number, details: Partial<Report> = {}) =>
      report({ id: 2, at: later, lost: { spear: 4, sword: 2 }, spy: sight(wall), ...details });

    // The attack was sized for the wall assumed: lower, as the scouts showed.
    expect(exclusionOf(withReport(undefined, lostTo(1)))).toBeNull();
    // With troops in it, or with nothing to tell why, the village is left alone.
    const troops = { defender: { units: { spear: 3 }, lost: {} } };
    expect(exclusionOf(withReport(undefined, lostTo(1, troops)))).toBe('losses');
    expect(exclusionOf(withReport(undefined, lostTo(1, { defender: null })))).toBe('losses');
    expect(exclusionOf(withReport(undefined, lostTo(1, { spy: null })))).toBe('losses');
    expect(exclusionOf(withReport(undefined, lostTo(0)))).toBe('losses');
    // Sized for the wall already known, it still lost units: something else is wrong.
    const known = withReport(undefined, report({ id: 1, at: T0, spy: sight(1) }));
    expect(exclusionOf(withReport(known, lostTo(1)))).toBe('losses');
    // Unless the wall has grown since.
    expect(exclusionOf(withReport(known, lostTo(2)))).toBeNull();
    // A wall whose defence Druid doesn't know is left alone all the same.
    expect(exclusionOf(withReport(undefined, lostTo(6)))).toBe('wall');
  });
});

describe('balanceAt', () => {
  const T0 = Date.parse('2026-11-27T10:00:00.000Z');
  const emptied = withReport(
    undefined,
    report({
      id: 1,
      at: new Date(T0).toISOString(),
      loot: loot(80, 10, 10, 400),
      spy: {
        resources: { wood: 0, stone: 0, iron: 0 },
        buildings: { wood: 2, stone: 1, storage: 1, hide: 1 },
        unitsAway: {},
      },
    }),
  );

  it('adds what the buildings produce since: tartak 2, cegielnia 1, no huta', () => {
    expect(balanceAt(emptied, CONTEXT, T0 + 2 * HOUR)).toEqual({ wood: 70, stone: 60, iron: 10 });
  });

  it('stops at what the spichlerz holds, less what the schowek hides', () => {
    // Spichlerz 1 holds 1000, schowek 1 hides 150: at most 850 of each to take.
    expect(balanceAt(emptied, CONTEXT, T0 + 100 * HOUR)).toEqual({
      wood: 850,
      stone: 850,
      iron: 500,
    });
  });
});

describe('expectationAt', () => {
  const T0 = Date.parse('2026-11-27T10:00:00.000Z');
  // Emptied at T0, with a scout: 35 + 30 + 5 = 70 an hour from then on.
  const emptied = withReport(
    undefined,
    report({
      id: 1,
      at: new Date(T0).toISOString(),
      loot: loot(80, 10, 10, 400),
      spy: {
        resources: { wood: 0, stone: 0, iron: 0 },
        buildings: { wood: 2, stone: 1, storage: 1, hide: 1 },
        unitsAway: {},
      },
    }),
  );
  const HALF_LIFE = 6;
  const discount = (hours: number) => 0.5 ** (hours / HALF_LIFE);

  it('moves from the news towards what a village without news typically holds, as it ages', () => {
    // The typical first visit brings 41. Two hours on, 140 are there and the news is worth
    // 79%; a day on, the spichlerz holds 2050 but the news is worth next to nothing, so the
    // village is worth about as much as one never visited.
    const twoHours = expectationAt(emptied, CONTEXT, T0 + 2 * HOUR, [], HALF_LIFE, 41);
    const aDay = expectationAt(emptied, CONTEXT, T0 + 24 * HOUR, [], HALF_LIFE, 41);

    expect(twoHours?.expected).toBeCloseTo(140 * discount(2) + 41 * (1 - discount(2)), 10);
    expect(aDay?.expected).toBeCloseTo(
      total(aDay!.balance) * discount(24) + 41 * (1 - discount(24)),
      10,
    );
    expect(aDay!.expected).toBeGreaterThan(41);
    expect(aDay!.expected).toBeLessThan(41 + 0.07 * total(aDay!.balance));
  });

  it('discounts the balance for the age of the news', () => {
    const expectation = expectationAt(emptied, CONTEXT, T0 + 2 * HOUR, [], HALF_LIFE, 0);

    expect(expectation?.balance).toEqual({ wood: 70, stone: 60, iron: 10 });
    expect(expectation?.confidence).toBeCloseTo(discount(2), 10);
    expect(expectation?.expected).toBeCloseTo(140 * discount(2), 10);
  });

  it('counts on an attack on its way taking what the village is expected to hold then', () => {
    // An hour on, 70 are there, of which it expects to find 70 × 0.89 = 62; it carries 50,
    // so 12 are left, and the news is an hour old again an hour after that.
    const expectation = expectationAt(
      emptied,
      CONTEXT,
      T0 + 2 * HOUR,
      [{ arrivesAt: T0 + HOUR, capacity: 50 }],
      HALF_LIFE,
      0,
    );

    const left = 70 * discount(1) - 50;
    expect(total(expectation!.balance)).toBeCloseTo(left + 70, 10);
    expect(expectation?.confidence).toBeCloseTo(discount(1), 10);
    expect(expectation?.expected).toBeCloseTo((left + 70) * discount(1), 10);
  });

  it('leaves only what grows back after an attack that can carry everything expected', () => {
    // Six hours on, 420 are there and 210 expected: four lekkich carry 320, all of it, so
    // the next attack finds what the half hour after them brings, not the 100 the full
    // estimate less their load would suggest.
    const expectation = expectationAt(
      emptied,
      CONTEXT,
      T0 + 6.5 * HOUR,
      [{ arrivesAt: T0 + 6 * HOUR, capacity: 320 }],
      HALF_LIFE,
      0,
    );

    expect(total(expectation!.balance)).toBeCloseTo(35, 10);
    expect(expectation?.expected).toBeCloseTo(35 * discount(0.5), 10);
  });

  it('finds as much whatever gets there later, and leaves out attacks already reported', () => {
    const later = [{ arrivesAt: T0 + 3 * HOUR, capacity: 400 }];
    const earlier = [{ arrivesAt: T0 - HOUR, capacity: 400 }];

    expect(
      expectationAt(emptied, CONTEXT, T0 + 2 * HOUR, later, HALF_LIFE, 0)?.expected,
    ).toBeCloseTo(140 * discount(2), 10);
    const reported = expectationAt(emptied, CONTEXT, T0 + 2 * HOUR, earlier, HALF_LIFE, 0);
    expect(reported?.expected).toBeCloseTo(140 * discount(2), 10);
    expect(reported?.spare).toBe(reported?.expected);
  });

  it('counts an attack getting there first only for what one on its way would leave', () => {
    // Three hours on, 210 are there, of which the attack on its way expects to find
    // 210 × 0.71 = 148; it carries 100, so 48 are left. One more attack getting there an
    // hour before it adds only those 48 to the loot, of the 111 it would find: the attack on
    // its way would carry the rest anyway.
    const onItsWay = [{ arrivesAt: T0 + 3 * HOUR, capacity: 100 }];

    const expectation = expectationAt(emptied, CONTEXT, T0 + 2 * HOUR, onItsWay, HALF_LIFE, 0);

    expect(expectation?.expected).toBeCloseTo(140 * discount(2), 10);
    expect(expectation?.spare).toBeCloseTo(210 * discount(3) - 100, 10);
  });

  it('goes by what the last of the attacks on their way would leave', () => {
    // After the first, 48 are left and the news is fresh again; an hour later 118 are
    // there, 106 expected, and the second carries 50 of them.
    const onTheirWay = [
      { arrivesAt: T0 + 4 * HOUR, capacity: 50 },
      { arrivesAt: T0 + 3 * HOUR, capacity: 100 },
    ];

    const expectation = expectationAt(emptied, CONTEXT, T0 + 2 * HOUR, onTheirWay, HALF_LIFE, 0);

    const afterFirst = 210 * discount(3) - 100;
    expect(expectation?.spare).toBeCloseTo((afterFirst + 70) * discount(1) - 50, 10);
  });

  it('leaves it all to an attack getting there first where the one on its way carries nothing', () => {
    // An attack that can carry everything leaves nothing; a lone scout carries nothing.
    const carriesAll = [{ arrivesAt: T0 + 3 * HOUR, capacity: 1_000 }];
    const scout = [{ arrivesAt: T0 + 3 * HOUR, capacity: 0 }];

    expect(expectationAt(emptied, CONTEXT, T0 + 2 * HOUR, carriesAll, HALF_LIFE, 0)?.spare).toBe(0);
    const scouted = expectationAt(emptied, CONTEXT, T0 + 2 * HOUR, scout, HALF_LIFE, 0);
    expect(scouted?.spare).toBe(scouted?.expected);
  });
});

describe('measuring the estimates against the reports', () => {
  // The real reports on village 483|542 of pl236 (November 2026).
  const REAL = [
    report({
      id: 192238,
      at: '2026-11-26T21:39:24.000Z',
      sent: { spy: 1 },
      spy: {
        resources: { wood: 73, stone: 15, iron: 15 },
        buildings: { main: 1, place: 1, wood: 1, farm: 1, storage: 2, hide: 1 },
        unitsAway: {},
      },
    }),
    report({
      id: 208067,
      at: '2026-11-27T00:36:44.000Z',
      loot: loot(162, 29, 29, 1250),
      spy: {
        resources: { wood: 0, stone: 0, iron: 0 },
        buildings: { main: 1, place: 1, wood: 1, farm: 1, storage: 2, hide: 1 },
        unitsAway: {},
      },
    }),
    report({ id: 282365, at: '2026-11-27T13:18:15.000Z', loot: loot(113, 16, 14, 325) }),
  ];

  it('predicts what the village produced overnight, and sees how much others took by day', () => {
    const { comparisons } = readHistories(REAL, CONTEXT);

    expect(comparisons).toEqual([
      // 73 wood left, plus 30 an hour; clay and iron at 5 an hour without their buildings.
      {
        reportId: 208067,
        villageId: 204,
        ageHours: expect.closeTo(2.956, 3) as number,
        predicted: 221,
        found: 220,
      },
      // Emptied at night, 12.7 hours of production, but only 143 were there to take.
      {
        reportId: 282365,
        villageId: 204,
        ageHours: expect.closeTo(12.692, 3) as number,
        predicted: 508,
        found: 143,
      },
    ]);
  });

  it('fits how soon villages have been raided by someone else', () => {
    // Of every 100 villages compared at each age, as many raided as a 2-hour half-life says:
    // 29 after an hour, 50 after two, 75 after four, 94 after eight.
    const comparisons: Comparison[] = [];
    for (const ageHours of [1, 2, 4, 8]) {
      const raided = Math.round(100 * (1 - 0.5 ** (ageHours / 2)));
      for (let n = 0; n < 100; n++) {
        comparisons.push({
          reportId: comparisons.length + 1,
          villageId: n,
          ageHours,
          predicted: 300,
          found: n < raided ? 20 : 250,
        });
      }
    }

    expect(measureHalfLife(comparisons)).toEqual({
      hours: expect.closeTo(2, 1) as number,
      comparisons: 400,
    });
  });

  it('counts a village as raided once it held less than a third of the prediction', () => {
    const found = (share: number) =>
      [1, 2, 3].map((ageHours): Comparison => ({
        reportId: ageHours,
        villageId: 1,
        ageHours,
        predicted: 300,
        found: 300 * share,
      }));

    // Half of the prediction is no raid, so nothing says villages get raided at all.
    expect(measureHalfLife(found(0.5)).hours).toBe(48);
    // A quarter is: every one was raided, as fast as can be.
    expect(measureHalfLife(found(0.25)).hours).toBe(0.5);
  });

  it('keeps the default until there are three comparisons', () => {
    expect(measureHalfLife([])).toEqual({ hours: DEFAULT_HALF_LIFE_HOURS, comparisons: 0 });
  });

  it('reads finding more than predicted as no loss, not as growth', () => {
    const plenty = (ageHours: number): Comparison => ({
      reportId: ageHours,
      villageId: 1,
      ageHours,
      predicted: 100,
      found: 300,
    });

    expect(measureHalfLife([plenty(1), plenty(2), plenty(3)]).hours).toBe(48);
  });

  it('halves the worth of an estimate every half-life', () => {
    expect(confidenceAfter(0, 6)).toBe(1);
    expect(confidenceAfter(6, 6)).toBe(0.5);
    expect(confidenceAfter(12, 6)).toBe(0.25);
  });

  it('takes the usual haul of a first attack, once there are three villages to go by', () => {
    const first = (id: number, villageId: number, carried: number) =>
      report({
        id,
        at: `2026-11-2${id}T10:00:00.000Z`,
        target: { ...VILLAGE, id: villageId },
        loot: loot(carried, 0, 0, 325),
      });

    expect(measureFirstVisits([first(1, 1, 75), first(2, 2, 3), first(3, 3, 39)], 325)).toEqual({
      haul: 39,
      visits: 3,
    });
    expect(measureFirstVisits([first(1, 1, 75)], 325)).toEqual({ haul: 325, visits: 0 });
  });

  it('assumes the usual buildings for villages no scout has seen', () => {
    const { histories } = readHistories(REAL, CONTEXT);

    expect(typicalBuildings(histories.values())).toEqual({
      wood: 1,
      stone: 0,
      iron: 0,
      storage: 2,
      hide: 1,
    });
    expect(typicalBuildings([])).toEqual({ wood: 1, stone: 1, iron: 1, storage: 1, hide: 1 });
  });
});
