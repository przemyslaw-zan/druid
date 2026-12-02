import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { message, type Attempt, type Command, type Report } from '@druid/shared';
import { describe, expect, it } from 'vitest';
import { useTempDir } from '../../test/helpers';
import { GameStore, GameStores, stoppedSample } from './game-store';

const tempDir = useTempDir();
const READ_AT = new Date('2026-11-27T14:00:00.000Z');
const WARSCHAU = { id: 377, name: 'Warschau', x: 484, y: 542 };
const BARBARIAN = { id: 4762, name: 'Wioska barbarzyńska', x: 480, y: 541 };

function open(): GameStore {
  return new GameStore(path.join(tempDir(), 'pl236.sqlite'));
}

/** Records Warschau as the account's village, whose attacks the reports are on. */
function ownWarschau(store: GameStore): GameStore {
  store.saveVillage(7, {
    village: WARSCHAU,
    home: {},
    faith: true,
    population: null,
    points: null,
    readAt: READ_AT.toISOString(),
  });
  return store;
}

function report(id: number, at: string, target = BARBARIAN): Report {
  return {
    id,
    at,
    from: WARSCHAU,
    target,
    targetPlayerId: 0,
    sent: { spear: 10, spy: 1 },
    lost: {},
    defender: { units: {}, lost: {} },
    loot: { resources: { wood: 94, stone: 94, iron: 14 }, carried: 202, capacity: 250 },
    spy: null,
  };
}

function command(id: number, arrivesAt: string, villageId = 377): Command {
  return {
    id,
    type: 'attack',
    villageId,
    target: BARBARIAN,
    targetPlayerId: 0,
    departedAt: '2026-11-27T13:56:25.000Z',
    arrivesAt,
    returnsAt: null,
    units: { spear: 10 },
  };
}

describe('GameStore', () => {
  it('keeps reports, and knows which of a list have been read', () => {
    const store = open();
    store.saveReport(report(1, '2026-11-27T10:00:00.000Z'), READ_AT);
    store.saveReport(report(3, '2026-11-27T12:00:00.000Z'), READ_AT);

    expect(store.knownReports([1, 2, 3, 4])).toEqual(new Set([1, 3]));
    expect(store.knownReports([])).toEqual(new Set());
    store.close();
  });

  it('lists the reports on a village, newest first', () => {
    const store = ownWarschau(open());
    store.saveReport(report(1, '2026-11-27T10:00:00.000Z'), READ_AT);
    store.saveReport(report(2, '2026-11-27T12:00:00.000Z'), READ_AT);
    store.saveReport(report(3, '2026-11-27T11:00:00.000Z', { ...BARBARIAN, id: 856 }), READ_AT);

    expect(store.reportsOn(4762).map((saved) => saved.id)).toEqual([2, 1]);
    expect(store.reportsOn(4762, 1).map((saved) => saved.id)).toEqual([2]);
    expect(store.reportsOn(856)).toEqual([
      report(3, '2026-11-27T11:00:00.000Z', { ...BARBARIAN, id: 856 }),
    ]);
    store.close();
  });

  it('replaces a village’s troop movements with each read, soonest first', () => {
    const store = open();
    store.saveCommands(377, [command(1, '2026-11-27T15:00:00.000Z')]);
    store.saveCommands(378, [command(9, '2026-11-27T14:00:00.000Z', 378)]);

    store.saveCommands(377, [
      command(3, '2026-11-27T16:00:00.000Z'),
      command(2, '2026-11-27T15:30:00.000Z'),
    ]);

    expect(store.commandsOf([377]).map((saved) => saved.id)).toEqual([2, 3]);
    expect(store.commandsOf([377, 378]).map((saved) => saved.id)).toEqual([9, 2, 3]);
    expect(store.command(1)).toBeUndefined();
    expect(store.command(2)).toEqual(command(2, '2026-11-27T15:30:00.000Z'));
    expect(store.commandsOf([])).toEqual([]);
    store.close();
  });

  it('remembers the account’s player and when it was read, ignoring letter case', () => {
    const store = open();
    expect(store.lastRead('Gracz_1')).toBeUndefined();

    store.saveRead('Gracz_1', 7, READ_AT);

    expect(store.lastRead('GRACZ_1')).toEqual({ playerId: 7, readAt: READ_AT });
    store.close();
  });

  it('keeps one player per account', () => {
    const store = open();
    store.saveRead('Gracz_1', 7, READ_AT);

    store.saveRead('gracz_1', 8, READ_AT);

    expect(store.lastRead('Gracz_1')?.playerId).toBe(8);
    store.close();
  });

  it('keeps the account’s villages with their units', () => {
    const store = open();
    const village = {
      village: WARSCHAU,
      home: { spear: 28 },
      faith: true,
      population: null,
      points: null,
      readAt: READ_AT.toISOString(),
    };

    store.saveVillage(7, village);
    store.saveVillage(7, { ...village, home: { spear: 18 } });

    expect(store.villagesOf(7)).toEqual([{ ...village, home: { spear: 18 } }]);
    expect(store.villagesOf(8)).toEqual([]);
    store.close();
  });

  it('keeps the world’s settings, and everything else, after reopening', () => {
    const config = {
      speed: 1,
      unitSpeed: 1,
      church: true,
      relics: false,
      attackRatio: null,
      fakeLimit: 0,
      units: [{ id: 'spear', speed: 18, carry: 25, attack: 10, pop: 1 }],
    };
    const first = open();
    expect(first.worldConfig()).toBeUndefined();
    first.saveWorldConfig(config, READ_AT);
    first.saveReport(report(1, '2026-11-27T10:00:00.000Z'), READ_AT);
    first.close();

    const second = open();

    expect(second.worldConfig()).toEqual(config);
    expect(second.knownReports([1])).toEqual(new Set([1]));
    second.close();
  });

  it('lists the reports on attacks from some villages since a moment, oldest first', () => {
    const store = open();
    const other = { ...WARSCHAU, id: 378 };
    store.saveReport(report(3, '2026-11-27T12:00:00.000Z'), READ_AT);
    store.saveReport(report(2, '2026-11-27T11:00:00.000Z'), READ_AT);
    store.saveReport(report(1, '2026-11-27T09:00:00.000Z'), READ_AT);
    store.saveReport({ ...report(4, '2026-11-27T11:30:00.000Z'), from: other }, READ_AT);
    const since = Date.parse('2026-11-27T10:00:00.000Z');

    expect(store.reportsFrom([377], since).map((saved) => saved.id)).toEqual([2, 3]);
    expect(store.reportsFrom([377, 378], since).map((saved) => saved.id)).toEqual([2, 4, 3]);
    expect(store.reportsFrom([], since)).toEqual([]);
    // And before a moment.
    const until = Date.parse('2026-11-27T12:00:00.000Z');
    expect(store.reportsFrom([377, 378], since, until).map((saved) => saved.id)).toEqual([2, 4]);
    store.close();
  });

  it('takes a report another player forwarded as news of the village, not as the account’s loot', () => {
    const store = ownWarschau(open());
    const theirs = { id: 365, name: '001', x: 488, y: 527 };
    store.saveReport(report(1, '2026-11-27T10:00:00.000Z'), READ_AT);
    store.saveReport({ ...report(2, '2026-11-27T11:00:00.000Z'), from: theirs }, READ_AT);

    expect(store.knownReports([1, 2])).toEqual(new Set([1, 2]));
    expect(store.allReports().map((saved) => saved.id)).toEqual([1, 2]);
    expect(store.reportsOn(BARBARIAN.id).map((saved) => saved.id)).toEqual([2, 1]);
    // The statistics count only the account's own attacks.
    expect(store.reportsFrom([WARSCHAU.id], 0).map((saved) => saved.id)).toEqual([1]);
    store.close();
  });

  it('lists every report oldest first, and every troop movement soonest first', () => {
    const store = ownWarschau(open());
    store.saveReport(report(2, '2026-11-27T12:00:00.000Z'), READ_AT);
    store.saveReport(report(1, '2026-11-27T10:00:00.000Z'), READ_AT);
    store.saveCommands(377, [command(5, '2026-11-27T16:00:00.000Z')]);
    store.saveCommands(378, [command(6, '2026-11-27T15:00:00.000Z', 378)]);

    expect(store.allReports().map((saved) => saved.id)).toEqual([1, 2]);
    expect(store.allCommands().map((saved) => saved.id)).toEqual([6, 5]);
    store.close();
  });

  it('keeps the whitelist of players in the order they were added', () => {
    const store = open();

    store.addToWhitelist(8, new Date('2026-11-27T10:00:00.000Z'));
    store.addToWhitelist(3, new Date('2026-11-27T11:00:00.000Z'));
    store.addToWhitelist(8, new Date('2026-11-27T12:00:00.000Z'));

    expect(store.whitelist()).toEqual([8, 3]);
    store.removeFromWhitelist(8);
    expect(store.whitelist()).toEqual([3]);
    store.close();
  });

  it('brings a file of the first version up to date, keeping what it holds', () => {
    const file = path.join(tempDir(), 'pl236.sqlite');
    const first = new GameStore(file);
    first.saveReport(report(1, '2026-11-27T10:00:00.000Z'), READ_AT);
    first.close();
    // As the first version left it: no whitelist, no farming yet.
    const db = new DatabaseSync(file);
    db.exec(
      `DROP TABLE whitelist; DROP TABLE farm_loops; DROP TABLE unit_limits; DROP TABLE attempts;
       DROP TABLE farm_samples; DROP INDEX reports_by_attacker; DROP TABLE relics;
       DROP TABLE populations; DROP TABLE relic_finds; PRAGMA user_version = 1`,
    );
    db.close();

    const upgraded = new GameStore(file);

    expect(upgraded.knownReports([1])).toEqual(new Set([1]));
    upgraded.addToWhitelist(8, READ_AT);
    expect(upgraded.whitelist()).toEqual([8]);
    upgraded.setUnitLimits(377, { light: 5 });
    expect(upgraded.unitLimits(377)).toEqual({ light: 5 });
    expect(upgraded.farmLoop('Gracz_1').mode).toBe('off');
    upgraded.saveFarmSample('Gracz_1', stoppedSample(READ_AT));
    expect(upgraded.farmSamples('Gracz_1')).toEqual([stoppedSample(READ_AT)]);
    expect(upgraded.reportsFrom([377], 0).map((saved) => saved.id)).toEqual([1]);
    upgraded.saveRelicsFound('Gracz_1', '2026-11-30', 1, READ_AT);
    expect(upgraded.relicsFound('Gracz_1', '2026-11-30')).toBe(1);
    const found = { id: 1, name: 'Tandetny topór', acquiredAt: READ_AT.toISOString() };
    upgraded.saveRelicFinds('Gracz_1', [found]);
    expect(upgraded.relicFinds('Gracz_1')).toEqual([found]);
    upgraded.saveVillage(7, {
      village: WARSCHAU,
      home: {},
      faith: true,
      population: 822,
      points: null,
      readAt: READ_AT.toISOString(),
    });
    expect(upgraded.populations([377], 0)).toEqual(
      new Map([[377, [{ at: READ_AT.getTime(), population: 822 }]]]),
    );
    upgraded.close();
  });

  it('keeps a village’s population whenever it changes, and tells it from a moment on', () => {
    const store = open();
    const read = (population: number | null, readAt: string) =>
      store.saveVillage(7, {
        village: WARSCHAU,
        home: {},
        faith: true,
        population,
        points: null,
        readAt,
      });
    const reading = (at: string, population: number) => ({ at: Date.parse(at), population });
    read(null, '2026-11-30T09:00:00.000Z');
    read(822, '2026-11-30T10:00:00.000Z');
    read(822, '2026-11-30T10:05:00.000Z');
    read(830, '2026-11-30T10:10:00.000Z');
    read(912, '2026-12-01T10:00:00.000Z');
    // A copy of an older read saved again (with the units it sent no longer at home).
    read(830, '2026-11-30T10:10:00.000Z');

    const all = [
      reading('2026-11-30T10:00:00.000Z', 822),
      reading('2026-11-30T10:10:00.000Z', 830),
      reading('2026-12-01T10:00:00.000Z', 912),
    ];
    expect(store.populations([377], 0)).toEqual(new Map([[377, all]]));
    // From the last reading before the moment on.
    expect(store.populations([377], Date.parse('2026-11-30T10:07:00.000Z'))).toEqual(
      new Map([[377, all]]),
    );
    expect(store.populations([377], Date.parse('2026-11-30T12:00:00.000Z'))).toEqual(
      new Map([[377, all.slice(1)]]),
    );
    expect(store.populations([378], 0)).toEqual(new Map());
    expect(store.populations([], 0)).toEqual(new Map());
    store.close();
  });

  it('keeps the player’s relics as first seen, and lists them from a moment on', () => {
    const store = open();
    const relic = (id: number, name: string, acquiredAt: string) => ({ id, name, acquiredAt });
    const spear = relic(1, 'Tandetna włócznia', '2026-11-30T08:35:33.000Z');
    const axe = relic(2, 'Tandetny topór', '2026-11-30T16:40:57.000Z');

    store.saveRelicFinds('Gracz_1', [axe, spear]);
    // The axe made better since: kept as it was found.
    store.saveRelicFinds('gracz_1', [relic(2, 'Solidny topór', '2026-12-01T09:00:00.000Z')]);
    store.saveRelicFinds('Gracz_2', [relic(3, 'Tandetna podkowa', '2026-11-30T12:00:00.000Z')]);

    expect(store.relicFinds('Gracz_1')).toEqual([spear, axe]);
    expect(store.relicFinds('Gracz_1', Date.parse('2026-11-30T12:00:00.000Z'))).toEqual([axe]);
    store.close();
  });

  it('keeps how many relics an account found on the day the treasury was read', () => {
    const store = open();

    store.saveRelicsFound('Gracz_1', '2026-11-30', 1, READ_AT);
    store.saveRelicsFound('gracz_1', '2026-11-30', 2, READ_AT);

    expect(store.relicsFound('Gracz_1', '2026-11-30')).toBe(2);
    // A new day starts from nothing known.
    expect(store.relicsFound('Gracz_1', '2026-12-01')).toBeUndefined();
    expect(store.relicsFound('Gracz_2', '2026-11-30')).toBeUndefined();
    store.close();
  });

  it('refuses a file written by a newer version of Druid', () => {
    const file = path.join(tempDir(), 'pl236.sqlite');
    const db = new DatabaseSync(file);
    db.exec('PRAGMA user_version = 99');
    db.close();

    expect(() => new GameStore(file)).toThrow(/newer version/);
  });
});

describe('GameStore, for farming', () => {
  const ATTACK = {
    group: 'fast' as const,
    village: BARBARIAN,
    playerId: 0,
    distance: 4.1,
    firstVisit: false,
    wall: 0,
    buildingsKnown: true,
    expected: 114,
    units: { light: 2, spy: 1 },
    capacity: 160,
    arrivesAt: '2026-11-27T14:41:00.000Z',
    returnsAt: '2026-11-27T15:22:00.000Z',
    score: 51.8,
  };

  function attempt(details: Partial<Attempt> = {}): Omit<Attempt, 'id'> {
    return {
      runId: '20261127-150000-abcd',
      username: 'Gracz_1',
      outcome: 'sent',
      reason: null,
      at: '2026-11-27T14:00:00.000Z',
      villageId: 377,
      attack: ATTACK,
      confirmation: { playerId: 0, durationSeconds: 2460, morale: 100, strength: 100 },
      commandId: 9001,
      arrivesAt: '2026-11-27T14:41:00.306Z',
      returnsAt: '2026-11-27T15:22:00.306Z',
      report: null,
      ...details,
    };
  }

  it('keeps every attempt, newest first, with its id', () => {
    const store = open();
    const first = store.saveAttempt(attempt());
    const second = store.saveAttempt(attempt({ at: '2026-11-27T14:05:00.000Z', outcome: 'dry' }));

    expect(second.id).toBeGreaterThan(first.id);
    expect(store.attempts('gracz_1').map((saved) => saved.id)).toEqual([second.id, first.id]);
    expect(store.attempts('Gracz_1', 1)).toEqual([second]);
    expect(store.allAttempts()).toEqual([first, second]);
    store.close();
  });

  it('lists the account’s attempts since a moment, oldest first', () => {
    const store = open();
    store.saveAttempt(attempt({ at: '2026-11-27T12:00:00.000Z' }));
    const later = store.saveAttempt(attempt({ at: '2026-11-27T14:10:00.000Z' }));
    const sooner = store.saveAttempt(attempt({ at: '2026-11-27T14:05:00.000Z', outcome: 'dry' }));
    store.saveAttempt(attempt({ username: 'Gracz_2' }));

    expect(store.attemptsSince('gracz_1', Date.parse('2026-11-27T13:00:00.000Z'))).toEqual([
      sooner,
      later,
    ]);
    store.close();
  });

  it('keeps the loop’s samples, oldest first, and lists them from a moment on', () => {
    const store = open();
    const sample = (at: string, light: number) => ({
      at: Date.parse(at),
      allotted: { light, spy: 1 },
      out: { light: 2 },
    });
    store.saveFarmSample('Gracz_1', sample('2026-11-27T14:20:00.000Z', 6));
    store.saveFarmSample('Gracz_1', sample('2026-11-27T14:00:00.000Z', 8));
    store.saveFarmSample('Gracz_1', stoppedSample(new Date('2026-11-27T14:30:00.000Z')));
    store.saveFarmSample('Gracz_2', sample('2026-11-27T14:10:00.000Z', 3));

    expect(store.farmSamples('gracz_1')).toEqual([
      sample('2026-11-27T14:00:00.000Z', 8),
      sample('2026-11-27T14:20:00.000Z', 6),
      { at: Date.parse('2026-11-27T14:30:00.000Z'), allotted: {}, out: {} },
    ]);
    expect(store.farmSamples('Gracz_1', Date.parse('2026-11-27T14:20:00.000Z'))).toHaveLength(2);
    store.close();
  });

  it('counts the units still out on attacks sent, not on ones only tried', () => {
    const store = open();
    store.saveAttempt(attempt());
    store.saveAttempt(attempt({ attack: { ...ATTACK, units: { light: 4 } } }));
    store.saveAttempt(attempt({ outcome: 'dry', returnsAt: '2026-11-27T15:30:00.000Z' }));
    store.saveAttempt(attempt({ villageId: 378 }));

    expect(store.farmingOut(377, new Date('2026-11-27T15:00:00.000Z'))).toEqual({
      light: 6,
      spy: 1,
    });
    // Back home by then.
    expect(store.farmingOut(377, new Date('2026-11-27T15:23:00.000Z'))).toEqual({});
    store.close();
  });

  it('gives a sent attack the report of its battle once that is read', () => {
    const store = open();
    const sent = store.saveAttempt(attempt());
    store.saveAttempt(attempt({ outcome: 'dry', commandId: null }));
    // Another attack on the village, an hour later, and the battle of the one sent.
    store.saveReport(report(7, '2026-11-27T15:41:00.000Z'), READ_AT);
    store.saveReport({ ...report(8, '2026-11-27T14:41:00.306Z'), lost: { light: 1 } }, READ_AT);

    expect(store.linkReports()).toBe(1);
    expect(store.attempts('Gracz_1').find((saved) => saved.id === sent.id)?.report).toEqual({
      id: 8,
      at: '2026-11-27T14:41:00.306Z',
      carried: 202,
      capacity: 250,
      lost: { light: 1 },
    });
    // Once is enough.
    expect(store.linkReports()).toBe(0);
    store.close();
  });

  it('holds back no village whose attack was too weak for the morale: the next is stronger', () => {
    const store = open();
    store.saveAttempt(
      attempt({
        outcome: 'skipped',
        reason: message('farm.reason.tooWeak', { strength: 100, morale: 63 }),
      }),
    );

    expect(store.refusedTargets('Gracz_1', new Date('2026-11-27T13:00:00.000Z'))).toEqual(
      new Set(),
    );
    store.close();
  });

  it('knows the morale the game last showed against each player', () => {
    const store = open();
    const shown = (playerId: number, morale: number, at: string) =>
      attempt({ at, confirmation: { playerId, durationSeconds: 2460, morale, strength: 100 } });
    store.saveAttempt(shown(9, 70, '2026-11-27T12:00:00.000Z'));
    store.saveAttempt(shown(9, 63, '2026-11-27T14:00:00.000Z'));
    store.saveAttempt(shown(0, 100, '2026-11-27T14:10:00.000Z'));
    store.saveAttempt(shown(8, 80, '2026-11-26T14:00:00.000Z'));

    // Barbarian villages have none, and an older figure is gone by.
    expect(store.moraleShown('Gracz_1', new Date('2026-11-27T00:00:00.000Z'))).toEqual(
      new Map([[9, 0.63]]),
    );
    store.close();
  });

  it('remembers the villages the game refused an attack on, but not units missing at home', () => {
    const store = open();
    const other = { ...BARBARIAN, id: 4763 };
    store.saveAttempt(attempt({ outcome: 'skipped', reason: message('farm.reason.ownerChanged') }));
    store.saveAttempt(
      attempt({
        outcome: 'skipped',
        reason: message('farm.reason.unitsMissing'),
        attack: { ...ATTACK, village: other },
      }),
    );

    expect(store.refusedTargets('Gracz_1', new Date('2026-11-27T13:00:00.000Z'))).toEqual(
      new Set([BARBARIAN.id]),
    );
    expect(store.refusedTargets('Gracz_1', new Date('2026-11-27T14:30:00.000Z'))).toEqual(
      new Set(),
    );
    store.close();
  });

  it('keeps each village’s limits, and the loop of each account', () => {
    const store = open();
    store.setUnitLimits(377, { light: 10, spy: 2 });
    expect(store.unitLimits(377)).toEqual({ light: 10, spy: 2 });
    store.setUnitLimits(377, {});
    expect(store.unitLimits(377)).toEqual({});

    expect(store.farmLoop('Gracz_1')).toEqual({
      mode: 'off',
      error: null,
      lastCycle: null,
    });
    const lastCycle = {
      runId: '20261127-150000-abcd',
      mode: 'live' as const,
      endedAt: '2026-11-27T15:00:30.000Z',
      outcome: 'completed' as const,
      sent: 3,
      tried: 0,
      skipped: 1,
    };
    store.saveFarmLoop('Gracz_1', { mode: 'live', error: null, lastCycle });
    expect(store.farmLoop('gracz_1')).toEqual({ mode: 'live', error: null, lastCycle });
    store.close();
  });

  it('adds a command just sent to the village’s movements', () => {
    const store = open();
    store.saveCommands(377, [command(1, '2026-11-27T15:00:00.000Z')]);
    store.saveCommand(command(2, '2026-11-27T14:30:00.000Z'));

    expect(store.commandsOf([377]).map((saved) => saved.id)).toEqual([2, 1]);
    store.close();
  });
});

describe('GameStores', () => {
  it('opens one store per world, and only for plain world ids', () => {
    const stores = new GameStores(tempDir());

    expect(stores.store('pl236')).toBe(stores.store('pl236'));
    expect(() => stores.store('../pl236')).toThrow();
    stores.close();
  });
});
