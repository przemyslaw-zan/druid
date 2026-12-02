import {
  defaultSettings,
  type Attempt,
  type Command,
  type FarmingSettings,
  type OutOfRange,
  type RelicHunt,
  type MapVillage,
  type Report,
  type UnitCounts,
  type WorldConfig,
} from '@druid/shared';
import { describe, expect, it } from 'vitest';
import { buildFarmModel, farmPlan, regularRaids, villageEstimate, type Returning } from './plan';
import { populationOf } from '@druid/shared';

const NOW = new Date('2026-11-27T15:00:00.000Z');
const MINUTE = 60_000;
const CONFIG: WorldConfig = {
  speed: 1,
  unitSpeed: 1,
  church: true,
  relics: false,
  attackRatio: null,
  fakeLimit: 0,
  units: [
    { id: 'spear', speed: 18, carry: 25, attack: 10, pop: 1 },
    { id: 'sword', speed: 22, carry: 15, attack: 25, pop: 1 },
    { id: 'axe', speed: 18, carry: 10, attack: 40, pop: 1 },
    { id: 'spy', speed: 9, carry: 0, attack: 0, pop: 2 },
    { id: 'light', speed: 10, carry: 80, attack: 130, pop: 4 },
    { id: 'heavy', speed: 11, carry: 50, attack: 150, pop: 6 },
    { id: 'knight', speed: 10, carry: 100, attack: 150, pop: 10 },
  ],
};
const HOME = { id: 377, name: 'Warschau', x: 500, y: 500 };

function village(id: number, dx: number, playerId = 0): MapVillage {
  return { id, name: `Wioska ${id}`, x: HOME.x + dx, y: HOME.y, playerId, points: 40 };
}

/** A report on a village: by default, the army came back below capacity, so it's empty. */
function emptiedAgo(target: MapVillage, minutes: number, details: Partial<Report> = {}): Report {
  return {
    id: target.id * 100 + minutes,
    at: new Date(NOW.getTime() - minutes * MINUTE).toISOString(),
    from: HOME,
    target: { id: target.id, name: target.name, x: target.x, y: target.y },
    targetPlayerId: target.playerId,
    sent: { light: 5, spy: 1 },
    lost: {},
    defender: { units: {}, lost: {} },
    loot: { resources: { wood: 50, stone: 20, iron: 10 }, carried: 80, capacity: 400 },
    // Tartak, cegielnia and huta at 1: 90 an hour; spichlerz 3, schowek 1.
    spy: {
      resources: { wood: 0, stone: 0, iron: 0 },
      buildings: { wood: 1, stone: 1, iron: 1, storage: 3, hide: 1 },
      unitsAway: {},
    },
    ...details,
  };
}

function attack(target: MapVillage, arrivesInMinutes: number, units: UnitCounts): Command {
  return {
    id: target.id,
    type: 'attack',
    villageId: HOME.id,
    target: { id: target.id, name: target.name, x: target.x, y: target.y },
    targetPlayerId: target.playerId,
    departedAt: NOW.toISOString(),
    arrivesAt: new Date(NOW.getTime() + arrivesInMinutes * MINUTE).toISOString(),
    returnsAt: null,
    units,
  };
}

function plan({
  villages,
  home,
  away = {},
  faith = true,
  reports = [],
  commands = [],
  settings = defaultSettings().farming,
  changed = [],
  farmedReach = 0,
  scoutsOut = 0,
  relics = null,
  returning = [],
  morale = new Map<number, number>(),
  outOfRange = [],
  playerAttack = 0,
}: {
  villages: MapVillage[];
  home: UnitCounts;
  away?: UnitCounts;
  faith?: boolean;
  reports?: Report[];
  commands?: Command[];
  settings?: FarmingSettings;
  /** Villages whose points changed since a scout last saw their buildings. */
  changed?: number[];
  farmedReach?: number;
  scoutsOut?: number;
  relics?: RelicHunt | null;
  returning?: Returning[];
  morale?: ReadonlyMap<number, number>;
  outOfRange?: OutOfRange[];
  playerAttack?: number;
}) {
  const model = buildFarmModel({ config: CONFIG, reports, commands });
  // The map's points when a scout saw the buildings: as now, unless they changed since.
  const seenPoints = new Map<number, number>();
  for (const target of villages) {
    if (model.histories.get(target.id)?.buildings === undefined) continue;
    seenPoints.set(target.id, changed.includes(target.id) ? target.points - 1 : target.points);
  }
  return farmPlan({
    now: NOW,
    config: CONFIG,
    settings,
    model,
    playerId: 7,
    village: HOME,
    home,
    away,
    faith,
    villages,
    seenPoints,
    farmedReach,
    scoutsOut,
    relics,
    returning,
    morale,
    outOfRange,
    playerAttack,
  });
}

/** A scout's report of a village with this wall, emptied two hours ago. */
function walled(target: MapVillage, wall: number): Report {
  return emptiedAgo(target, 120, {
    spy: {
      resources: { wood: 0, stone: 0, iron: 0 },
      buildings: { wood: 1, stone: 1, iron: 1, storage: 3, hide: 1, wall },
      unitsAway: {},
    },
  });
}

describe('farmPlan', () => {
  it('sizes an attack on a known village to what it is expected to hold, without a scout', () => {
    const near = village(1, 2);

    const { attacks } = plan({
      villages: [near],
      home: { light: 10, spy: 1 },
      reports: [emptiedAgo(near, 60)],
    });

    // Lekka kawaleria gets there in 20 minutes: 80 minutes of 90 an hour is 120, trusted
    // 0.5^(1.33 h ÷ 6 h) = 86% by then; for the rest, what a first visit typically brings
    // (325 until three are measured): 103 + 46. Two lekkich carry the 149.
    expect(attacks).toEqual([
      expect.objectContaining({
        group: 'fast',
        village: { id: 1, name: 'Wioska 1', x: 502, y: 500 },
        firstVisit: false,
        expected: 149,
        // The scout at home stays: none goes with a raid, and this village needs no look.
        units: { light: 2 },
        capacity: 160,
        arrivesAt: '2026-11-27T15:20:00.000Z',
        returnsAt: '2026-11-27T15:40:00.000Z',
      }),
    ]);
  });

  it('scouts a village no scout has seen, and raids it only once one has', () => {
    const unknown = village(2, 3);

    const result = plan({ villages: [unknown], home: { light: 10, spy: 2 } });

    // A zwiadowca takes 9 minutes a square: there in 27 minutes, back in 54.
    expect(result.attacks).toEqual([
      expect.objectContaining({
        kind: 'scout',
        village: expect.objectContaining({ id: 2 }) as unknown,
        firstVisit: true,
        buildingsKnown: false,
        expected: 0,
        units: { spy: 1 },
        arrivesAt: '2026-11-27T15:27:00.000Z',
        returnsAt: '2026-11-27T15:54:00.000Z',
      }),
    ]);
    expect(result.ranking.fast).toEqual([]);
    // Before any village is farmed regularly, scouting reaches the nearest target, and the
    // scouting width (1 square) beyond.
    expect(result.scouting).toEqual({ farmed: 0, reach: 4, villages: 1, due: 1, scoutsOut: 0 });
  });

  it('holds raids on a village whose points changed until its scout has reported', () => {
    const changed = village(1, 2);
    const steady = village(2, 3);
    const reports = [emptiedAgo(changed, 120), emptiedAgo(steady, 120)];

    // A building added, or knocked down: whatever it is, it could be a wall.
    const result = plan({
      villages: [changed, steady],
      home: { light: 10, spy: 1 },
      reports,
      changed: [changed.id],
    });

    expect(result.attacks.map((attack) => [attack.kind ?? 'raid', attack.village.id])).toEqual([
      ['scout', 1],
      ['raid', 2],
    ]);
    expect(result.ranking.fast.map((ranked) => ranked.village.id)).toEqual([2]);
    // With its scout on the way, no second one goes, and still no raid.
    const waiting = plan({
      villages: [changed, steady],
      home: { light: 10, spy: 1 },
      reports,
      changed: [changed.id],
      commands: [attack(changed, 10, { spy: 1 })],
    });
    expect(waiting.attacks.map((attack) => [attack.kind ?? 'raid', attack.village.id])).toEqual([
      ['raid', 2],
    ]);
    expect(waiting.scouting).toMatchObject({ due: 1 });
  });

  it('scouts the targets waiting for a look nearest first, whatever raids would do', () => {
    const [near, changed, farther, fresh, beyond] = [
      village(1, 1),
      village(3, 2),
      village(2, 3),
      village(4, 2),
      village(5, 6),
    ];
    const villages = [beyond, fresh, farther, changed, near];
    // Seen by a scout: one since changed, one not. The other two never seen.
    const reports = [emptiedAgo(changed, 60), emptiedAgo(fresh, 60)];

    const two = plan({ villages, home: { spy: 2 }, reports, changed: [3], farmedReach: 4 });
    const all = plan({ villages, home: { spy: 9 }, reports, changed: [3], farmedReach: 4 });

    expect(two.attacks.map((attack) => attack.village.id)).toEqual([1, 3]);
    expect(all.attacks.map((attack) => attack.village.id)).toEqual([1, 3, 2]);
    // 4 squares farmed regularly and 1 beyond: the one at 6 squares is out of reach.
    expect(all.scouting).toEqual({ farmed: 4, reach: 5, villages: 4, due: 3, scoutsOut: 0 });
  });

  it('reaches the scouting width beyond the villages farmed regularly, those included', () => {
    const [farmed, within, outside] = [village(1, 6), village(2, 7), village(3, 8)];
    const villages = [farmed, within, outside];

    const result = plan({ villages, home: { spy: 4 }, farmedReach: 6 });
    const wider = plan({
      villages,
      home: { spy: 4 },
      farmedReach: 6,
      settings: { ...defaultSettings().farming, scoutingWidth: 2 },
    });

    expect(result.attacks.map((attack) => attack.village.id)).toEqual([1, 2]);
    expect(result.scouting).toEqual({ farmed: 6, reach: 7, villages: 2, due: 2, scoutsOut: 0 });
    expect(wider.attacks.map((attack) => attack.village.id)).toEqual([1, 2, 3]);
  });

  it('scouts a village raided without a scout before raiding it again', () => {
    const full = village(1, 2);
    const known = village(2, 1);
    const reports = [
      // The army came back full, without a scout: its buildings were never seen.
      emptiedAgo(full, 60, {
        spy: null,
        loot: { resources: { wood: 200, stone: 100, iron: 100 }, carried: 400, capacity: 400 },
      }),
      emptiedAgo(known, 120),
    ];

    const result = plan({ villages: [known, full], home: { light: 10, spy: 1 }, reports });

    expect(result.attacks.map((attack) => [attack.kind ?? 'raid', attack.village.id])).toEqual([
      ['scout', 1],
      ['raid', 2],
    ]);
    expect(result.attacks[0]).toMatchObject({ firstVisit: false, buildingsKnown: false });
  });

  it('lets the infantry pick first, so the cavalry goes farther and the infantry is back sooner', () => {
    const near = village(1, 2);
    const far = village(2, 5);

    const { attacks } = plan({
      villages: [near, far],
      home: { spear: 10, sword: 5, light: 5 },
      reports: [emptiedAgo(near, 120), emptiedAgo(far, 120)],
    });

    // On score alone the cavalry would take the close village (back in 40 minutes). Picking
    // first, the infantry takes it and is back in 88 minutes; the cavalry goes farther, back
    // in 100.
    expect(attacks.map(({ group, village, returnsAt }) => [group, village.id, returnsAt])).toEqual([
      ['slow', 1, '2026-11-27T16:28:00.000Z'],
      ['fast', 2, '2026-11-27T16:40:00.000Z'],
    ]);
  });

  it('weighs what a village holds against how far it is, more gently with the extra hour', () => {
    const near = village(1, 1);
    const farther = village(2, 5);
    const reports = [emptiedAgo(near, 30), emptiedAgo(farther, 180)];
    const ranking = (extraHours: number) =>
      plan({
        villages: [near, farther],
        home: {},
        away: { light: 10 },
        reports,
        settings: { ...defaultSettings().farming, extraHours },
      }).ranking.fast.map((ranked) => ranked.village.id);

    // About 56 an hour's ride away against about 220 five times farther.
    expect(ranking(1)).toEqual([2, 1]);
    expect(ranking(0)).toEqual([1, 2]);
  });

  it('goes farther once the close villages are dry', () => {
    const near = village(1, 1);
    const far = village(2, 6);

    const result = plan({
      villages: [near, far],
      home: { light: 10, spy: 1 },
      reports: [emptiedAgo(near, 0), emptiedAgo(far, 600)],
    });

    expect(result.dry).toBe(1);
    expect(result.ranking.fast.map((ranked) => ranked.village.id)).toEqual([2]);
    expect(result.attacks.map((planned) => planned.village.id)).toEqual([2]);
  });

  it('sends more to a player’s village the lower the morale against the player', () => {
    // A player's village a scout saw without a wall, raided two hours ago.
    const players = village(1, 2, 9);
    const sent = (morale: number) =>
      plan({
        villages: [players],
        home: { spear: 40, sword: 40 },
        reports: [emptiedAgo(players, 120)],
        morale: new Map([[9, morale]]),
      }).attacks[0]?.units;

    // At 63% the attack keeps less of its strength, so it takes more miecznicy to lose none.
    expect(sent(0.63)?.sword ?? 0).toBeGreaterThan(sent(1)?.sword ?? 0);
  });

  it('sends a player’s village at least the population the game asks of an attack on a player', () => {
    // Emptied five minutes ago, both: one lekki carries what they hold.
    const [barbarian, players] = [village(1, 2), village(2, 2, 9)];
    const { attacks } = plan({
      villages: [barbarian, players],
      home: { light: 10 },
      reports: [emptiedAgo(barbarian, 5), emptiedAgo(players, 5)],
      // From a village of 539 points, the game asked at least 5.
      playerAttack: 5,
    });

    // A lekki is 4 of population: the player's village takes two.
    expect(new Map(attacks.map((attack) => [attack.village.id, attack.units]))).toEqual(
      new Map([
        [1, { light: 1 }],
        [2, { light: 2 }],
      ]),
    );
  });

  it('sends a player’s village never seen as many scouts as an attack on a player needs', () => {
    const players = village(1, 2, 9);

    const { attacks } = plan({ villages: [players], home: { spy: 4 }, playerAttack: 5 });

    // A zwiadowca is 2 of population: it takes three to make the 5.
    expect(attacks.map((attack) => [attack.kind, attack.units])).toEqual([['scout', { spy: 3 }]]);
  });

  it('passes the players out of range on to the plan', () => {
    const barred = { playerId: 9, points: 36, ratio: 10, until: '2027-01-24T11:00:00.000Z' };

    expect(plan({ villages: [], home: {}, outOfRange: [barred] }).outOfRange).toEqual([barred]);
  });

  it('sends pikinierzy that couldn’t attack by themselves along with the miecznicy', () => {
    const target = village(1, 2);

    const { attacks } = plan({
      villages: [target],
      home: { spear: 9, sword: 4, spy: 1 },
      reports: [emptiedAgo(target, 120)],
    });

    // The village's load needs fewer, but pikinierzy left home without miecznicy could never
    // go: with them, the attack still wins without losses at the worst luck.
    expect(attacks.map((planned) => planned.units)).toEqual([{ spear: 9, sword: 4 }]);
  });

  it('sends along every pikinier the miecznicy left at home make strong enough to go', () => {
    const target = village(1, 1);
    const spy = {
      resources: { wood: 80, stone: 80, iron: 80 },
      buildings: { wood: 1, storage: 3 },
      unitsAway: {},
    };

    const { attacks } = plan({
      villages: [target],
      home: { spear: 28, sword: 25 },
      faith: false,
      reports: [emptiedAgo(target, 48 * 60, { spy })],
    });

    // Sized to the haul at half strength: 14 pikinierów and 15 miecznicy. Of the rest, all 14
    // pikinierzy would make the attack lose one at the worst luck (more units, more to lose),
    // but once the other miecznicy go, they can all go too.
    expect(attacks.map((planned) => planned.units)).toEqual([{ spear: 28, sword: 25 }]);
  });

  it('makes slow attacks strong enough to win without losses, then drops spare carriers', () => {
    const small = village(1, 2);
    const big = village(2, 3);

    const { attacks } = plan({
      villages: [small, big],
      home: { spear: 14, sword: 10, spy: 2 },
      reports: [emptiedAgo(small, 20), emptiedAgo(big, 240)],
    });

    // Pikinierzy alone would need 76 to lose none even to an empty village at −25% luck,
    // so miecznicy go too, and set the pace: 22 minutes a square.
    expect(attacks.map(({ village, units, arrivesAt }) => [village.id, units, arrivesAt])).toEqual([
      [2, { spear: 13, sword: 5 }, '2026-11-27T16:06:00.000Z'],
      [1, { spear: 1, sword: 5 }, '2026-11-27T15:44:00.000Z'],
    ]);
  });

  it('sends enough to beat a wall without losses: four lekkich for wall 1, as the simulator shows', () => {
    const target = village(1, 2);

    const { attacks } = plan({
      villages: [target],
      home: { light: 10 },
      reports: [walled(target, 1)],
    });

    expect(attacks).toEqual([
      expect.objectContaining({
        village: expect.objectContaining({ id: 1 }) as unknown,
        wall: 1,
        units: { light: 4 },
      }),
    ]);
  });

  it('needs far more when the village’s troops fight without faith, at half strength', () => {
    const target = village(1, 2);

    const { attacks } = plan({
      villages: [target],
      home: { light: 40 },
      faith: false,
      reports: [walled(target, 1)],
    });

    expect(attacks.map((planned) => planned.units)).toEqual([{ light: 32 }]);
  });

  it('leaves a village out where the group’s units couldn’t win without losses', () => {
    const target = village(1, 2);

    // Wall 2 holds 194: it takes 32 lekkich at the worst luck, and there are 10.
    const result = plan({ villages: [target], home: { light: 10 }, reports: [walled(target, 2)] });

    expect(result.ranking.fast).toEqual([]);
    expect(result.attacks).toEqual([]);
  });

  it('leaves out villages with losses, defenders or a wall higher than known, and its own', () => {
    const lost = village(1, 3);
    const defended = village(2, 1);
    const fortified = village(3, 2);
    const own = village(4, 1, 7);

    const result = plan({
      villages: [lost, defended, fortified, own],
      home: { light: 10 },
      reports: [
        emptiedAgo(lost, 120, { lost: { light: 1 } }),
        emptiedAgo(defended, 120, { defender: { units: { spear: 3 }, lost: {} } }),
        walled(fortified, 6),
      ],
    });

    expect(result.excluded.map((excluded) => [excluded.village.id, excluded.reason])).toEqual([
      [2, 'defenders'],
      [3, 'wall'],
      [1, 'losses'],
    ]);
    expect(result.attacks).toEqual([]);
    expect(result.ranking.fast).toEqual([]);
  });

  it('expects less where attacks on their way will take some first', () => {
    const target = village(1, 2);
    const reports = [emptiedAgo(target, 120)];
    const free = plan({ villages: [target], home: {}, away: { light: 10 }, reports }).ranking
      .fast[0];

    const shared = plan({
      villages: [target],
      home: {},
      away: { light: 10 },
      reports,
      commands: [attack(target, 5, { light: 1 })],
    }).ranking.fast[0];

    expect(free!.expected - shared!.expected).toBeGreaterThan(50);
  });

  it('sends no cavalry ahead of infantry on its way for what the infantry would carry anyway', () => {
    const target = village(1, 2);

    // The infantry gets there in an hour and can carry 1 000, more than the village will
    // hold; lekka kawaleria would get there first, in 20 minutes, but add nothing.
    const result = plan({
      villages: [target],
      home: { light: 10 },
      reports: [emptiedAgo(target, 120)],
      commands: [attack(target, 60, { spear: 40 })],
    });

    expect(result.attacks).toEqual([]);
    expect(result.ranking.fast).toEqual([]);
    // It isn't dry, though: it holds more than the smallest haul.
    expect(result.dry).toBe(0);
  });

  it('sends it for what the infantry on its way can’t carry', () => {
    const target = village(1, 2);
    const rich = emptiedAgo(target, 120, {
      spy: {
        resources: { wood: 800, stone: 800, iron: 800 },
        buildings: { wood: 1, stone: 1, iron: 1, storage: 3, hide: 1 },
        unitsAway: {},
      },
    });

    const { attacks, ranking } = plan({
      villages: [target],
      home: { light: 20 },
      reports: [rich],
      commands: [attack(target, 60, { spear: 40 })],
    });

    // Three hours after the news, the infantry finds 2 670 trusted 71% and carries 1 000 of
    // the 1 983 expected; the lekka kawaleria, there 40 minutes before it, counts on the rest.
    const trusted = (hours: number) => 0.5 ** (hours / 6);
    const believed = (hours: number) =>
      (2400 + 90 * hours) * trusted(hours) + 325 * (1 - trusted(hours));
    const left = believed(3) - 1000;
    expect(ranking.fast[0]).toMatchObject({
      expected: Math.round(left),
      claimed: Math.round(believed(7 / 3) - left),
    });
    expect(attacks).toEqual([
      expect.objectContaining({ expected: Math.round(left), units: { light: 13 } }),
    ]);
  });

  it('counts on an attack on its way taking what it is expected to find, then what grows back', () => {
    // Emptied six hours ago: 540 there, about 290 expected once the news is that old (first
    // visits typically bring 40, as three other villages' did). Four lekkich get there in
    // 10 minutes and carry 320, all of it.
    const target = village(1, 2);
    const firstVisits = [7, 8, 9].map((id) =>
      emptiedAgo(village(id, 9), 600, {
        loot: { resources: { wood: 20, stone: 10, iron: 10 }, carried: 40, capacity: 400 },
      }),
    );
    const reports = [emptiedAgo(target, 360), ...firstVisits];
    const commands = [attack(target, 10, { light: 4 })];

    const { ranking } = plan({
      villages: [target],
      home: {},
      away: { spear: 20, sword: 10 },
      reports,
      commands,
    });

    // Infantry gets there 34 minutes after them: 34 minutes of 90 an hour, barely aged.
    const grown = (34 / 60) * 90;
    const trusted = 0.5 ** (34 / 60 / 6);
    expect(ranking.slow[0]?.expected).toBe(Math.round(grown * trusted + 40 * (1 - trusted)));
    expect(ranking.slow[0]?.estimate).toBe(Math.round(grown));
  });

  it('sends no raid where no scout has seen the buildings, whatever earlier raids found', () => {
    // Raided before without a scout, and without losses: what it held is known, its wall
    // isn't, and nothing is assumed of it.
    const unseen = village(1, 3);

    const result = plan({
      villages: [unseen],
      home: { spear: 20, sword: 10, light: 5 },
      reports: [emptiedAgo(unseen, 120, { spy: null })],
    });

    expect(result.attacks).toEqual([]);
    expect(result.ranking.slow).toEqual([]);
    expect(result.ranking.fast).toEqual([]);
    expect(result.scouting).toMatchObject({ due: 1 });
  });

  it('keeps farming a village where a wall its scouts saw the first time cost units, sized to it', () => {
    const target = village(1, 2);
    const firstSight = emptiedAgo(target, 120, {
      sent: { spear: 10, sword: 5, spy: 1 },
      lost: { spear: 4, sword: 2 },
      spy: {
        resources: { wood: 0, stone: 0, iron: 0 },
        buildings: { wood: 1, stone: 1, iron: 1, storage: 3, hide: 1, wall: 1 },
        unitsAway: {},
      },
    });

    const result = plan({
      villages: [target],
      home: { spear: 20, sword: 10, light: 10, spy: 1 },
      reports: [firstSight],
    });

    // The infantry can't beat wall 1 without losses; four lekkich can.
    expect(result.excluded).toEqual([]);
    expect(result.attacks).toEqual([
      expect.objectContaining({ group: 'fast', wall: 1, units: { light: 4 } }),
    ]);
  });

  describe('relic hunting', () => {
    const villages = [1, 2, 3, 4, 5, 6, 7, 8].map((id) => village(id, id));
    const reports = villages.map((target) => emptiedAgo(target, 120));
    // 5% of a village of 746 is 38.
    const HUNT: RelicHunt = {
      found: 0,
      limit: 2,
      population: 746,
      needed: 38,
      onTheWay: false,
      tries: { count: 2, sinceFind: false },
    };
    const relicAttacks = (result: ReturnType<typeof plan>) =>
      result.attacks.filter((attack) => attack.relic);

    it('makes one attack big enough for a relic, where it costs the least loot', () => {
      const result = plan({
        villages,
        home: { spear: 60, sword: 20, light: 12 },
        reports,
        relics: HUNT,
      });

      // Pikinierzy are the ones left over; ten lekkich in one attack would cost raids.
      const [relic, ...more] = relicAttacks(result);
      expect(more).toEqual([]);
      expect(relic).toMatchObject({ group: 'slow' });
      expect(populationOf(relic!.units, CONFIG)).toBeGreaterThanOrEqual(38);
      expect(result.attacks.some((attack) => attack.group === 'fast')).toBe(true);
      expect(result.relics).toEqual({ ...HUNT, gathering: null });
    });

    it('makes it of cavalry when there is no infantry: the rycerz first, then lekkich', () => {
      const result = plan({ villages, home: { light: 20, knight: 1 }, reports, relics: HUNT });

      expect(relicAttacks(result).map((attack) => attack.units)).toEqual([{ knight: 1, light: 7 }]);
    });

    it('makes none once the day’s relics are found, or while one is on its way', () => {
      const home = { spear: 60, sword: 20, light: 12 };

      for (const relics of [{ ...HUNT, found: 2 }, { ...HUNT, onTheWay: true }, null]) {
        const result = plan({ villages, home, reports, relics });
        expect(relicAttacks(result)).toEqual([]);
        expect(result.attacks.length).toBeGreaterThan(0);
      }
    });

    it('sends the relic’s attack where its load is used best, though a closer village scores more', () => {
      // A scout saw 300 next door and 900 five squares away, an hour ago.
      const seen = (target: MapVillage, each: number) =>
        emptiedAgo(target, 60, {
          spy: {
            resources: { wood: each, stone: each, iron: each },
            buildings: { wood: 1, stone: 1, iron: 1, storage: 5, hide: 1 },
            unitsAway: {},
          },
        });
      const [near, far] = [village(1, 1), village(2, 5)];

      const result = plan({
        villages: [near, far],
        home: { spear: 60, sword: 20 },
        reports: [seen(near, 100), seen(far, 300)],
        relics: HUNT,
      });

      // The 42 units and their 1 010 carry go for the 900; the 300 still gets a raid.
      expect(result.ranking.slow[0]?.village.id).toBe(1);
      expect(relicAttacks(result).map((attack) => attack.village.id)).toEqual([2]);
      expect(result.attacks.map((attack) => attack.village.id).sort()).toEqual([1, 2]);
    });

    it('keeps the units coming home until they make a relic’s attack, in the group that has them first', () => {
      // At home, neither group reaches 38: 12 of infantry and 12 of cavalry. Pikinierzy and
      // miecznicy are back in half an hour, five more lekkich in an hour: too few anyway.
      const result = plan({
        villages,
        home: { spear: 10, sword: 2, light: 3 },
        away: { spear: 30, sword: 4, light: 5 },
        returning: [
          { at: NOW.getTime() + 30 * MINUTE, units: { spear: 30, sword: 4 } },
          { at: NOW.getTime() + 60 * MINUTE, units: { light: 5 } },
        ],
        reports,
        relics: HUNT,
      });

      expect(relicAttacks(result)).toEqual([]);
      expect(result.relics?.gathering).toEqual({
        group: 'slow',
        units: { spear: 38, sword: 4 },
        at: '2026-11-27T15:30:00.000Z',
      });
      // The pikinierzy and miecznicy at home wait for the rest; the lekkich still farm.
      expect(result.attacks.some((attack) => attack.units.spear || attack.units.sword)).toBe(false);
      expect(result.attacks.some((attack) => attack.units.light)).toBe(true);
    });

    it('gathers the cavalry when the infantry may not farm', () => {
      // With the infantry's limits at nothing, the plan has none of it, home or out.
      const result = plan({
        villages,
        home: { light: 4 },
        away: { light: 6, knight: 1 },
        returning: [{ at: NOW.getTime() + 20 * MINUTE, units: { light: 6, knight: 1 } }],
        reports,
        relics: HUNT,
      });

      expect(result.relics?.gathering).toEqual({
        group: 'fast',
        units: { knight: 1, light: 7 },
        at: '2026-11-27T15:20:00.000Z',
      });
      expect(result.attacks).toEqual([]);
    });

    it('gathers lekkich alone when the rycerz is away for hours', () => {
      const result = plan({
        villages,
        home: { light: 6 },
        away: { light: 6, knight: 1 },
        returning: [
          { at: NOW.getTime() + 10 * MINUTE, units: { light: 6 } },
          { at: NOW.getTime() + 300 * MINUTE, units: { knight: 1 } },
        ],
        reports,
        relics: HUNT,
      });

      // Ten lekkich are 40, home in ten minutes; with the rycerz it would take five hours.
      expect(result.relics?.gathering).toEqual({
        group: 'fast',
        units: { light: 10 },
        at: '2026-11-27T15:10:00.000Z',
      });
    });

    it('farms as usual when no group can ever make an attack that big', () => {
      const result = plan({ villages, home: { light: 5 }, reports, relics: HUNT });

      expect(relicAttacks(result)).toEqual([]);
      expect(result.relics?.gathering).toBeNull();
      expect(result.attacks.length).toBeGreaterThan(0);
    });
  });

  it('says what the measurements rest on', () => {
    const { model } = plan({ villages: [], home: {} });

    expect(model).toEqual({
      halfLifeHours: 6,
      comparisons: 0,
      firstVisitHaul: 325,
      firstVisits: 0,
      extraHours: 1,
    });
  });
});

describe('villageEstimate', () => {
  it('gives what a known village holds now, before and after the age discount', () => {
    const target = village(1, 2);
    const model = buildFarmModel({
      config: CONFIG,
      reports: [emptiedAgo(target, 360)],
      commands: [],
    });

    expect(villageEstimate(model, 1, NOW)).toEqual({
      firstVisit: false,
      // Six hours of 90 an hour, trusted half after six hours; the other half is what a
      // first visit typically brings (325 until three are measured).
      estimate: 540,
      expected: 433,
      resources: { wood: 180, stone: 180, iron: 180 },
      confidence: 0.5,
      perHour: 90,
      buildingsKnown: true,
      lastReportAt: '2026-11-27T09:00:00.000Z',
      excluded: null,
    });
  });

  it('expects a first attack’s usual haul from a village it knows nothing about', () => {
    const model = buildFarmModel({
      config: CONFIG,
      reports: [],
      commands: [],
    });

    expect(villageEstimate(model, 99, NOW)).toMatchObject({
      firstVisit: true,
      expected: 325,
      estimate: null,
      buildingsKnown: false,
    });
  });
});

describe('regularRaids', () => {
  function sent(
    target: MapVillage,
    minutesAgo: number,
    {
      scout = false,
      backInMinutes = -10,
      outcome = 'sent',
    }: { scout?: boolean; backInMinutes?: number; outcome?: Attempt['outcome'] } = {},
  ): Attempt {
    const at = new Date(NOW.getTime() - minutesAgo * MINUTE).toISOString();
    const returnsAt = new Date(NOW.getTime() + backInMinutes * MINUTE).toISOString();
    return {
      id: minutesAgo,
      runId: '20261127-150000-abcd',
      username: 'Gracz_1',
      outcome,
      reason: null,
      at,
      villageId: HOME.id,
      attack: {
        group: 'fast',
        village: { id: target.id, name: target.name, x: target.x, y: target.y },
        playerId: target.playerId,
        distance: target.x - HOME.x,
        firstVisit: false,
        wall: 0,
        buildingsKnown: true,
        expected: scout ? 0 : 150,
        units: scout ? { spy: 1 } : { light: 2 },
        capacity: scout ? 0 : 160,
        arrivesAt: at,
        returnsAt,
        score: scout ? 0 : 50,
        ...(scout && { kind: 'scout' }),
      },
      confirmation: null,
      commandId: outcome === 'sent' ? 9000 + minutesAgo : null,
      arrivesAt: at,
      returnsAt,
      report: null,
    };
  }

  it('finds how far the farthest village raided at least twice is, and the scouts out', () => {
    const [near, far, once, looked] = [village(1, 2), village(2, 7), village(3, 9), village(4, 12)];

    const found = regularRaids(
      [
        sent(near, 600),
        sent(near, 300),
        sent(far, 500),
        sent(far, 200),
        sent(once, 100),
        // A dry run sends nothing, and scouts don't raid.
        sent(once, 50, { outcome: 'dry' }),
        sent(looked, 90, { scout: true, backInMinutes: 60 }),
        sent(looked, 1000, { scout: true }),
      ],
      NOW,
    );

    // One scout is still out; the other came back ten minutes ago.
    expect(found).toEqual({ farmedReach: 7, scoutsOut: 1 });
  });

  it('counts every scout a run to a player’s village took', () => {
    const run = sent(village(4, 12, 9), 90, { scout: true, backInMinutes: 60 });

    const found = regularRaids([{ ...run, attack: { ...run.attack, units: { spy: 3 } } }], NOW);

    expect(found.scoutsOut).toBe(3);
  });

  it('reaches nowhere before anything is farmed regularly', () => {
    expect(regularRaids([], NOW)).toEqual({ farmedReach: 0, scoutsOut: 0 });
  });
});
