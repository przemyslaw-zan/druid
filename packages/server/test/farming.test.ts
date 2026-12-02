import { readFile } from 'node:fs/promises';
import {
  defaultSettings,
  FarmingSchema,
  FarmStatsSchema,
  GamePlanSchema,
  GameWorldSchema,
  type CycleMode,
  type RunEvent,
} from '@druid/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { dataPaths, runPaths } from '../src/storage/paths';
import { FAKE_TARGETS, type FakeGame, type FakeReport } from './fake-game';
import { startHarness, type Harness } from './harness';
import { readJsonLines } from './helpers';

let harness: Harness | undefined;

afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

const WARSCHAU = { id: 377, name: 'Warschau', x: 484, y: 542 };
/** The barbarian village of the fake map, one square away; no report mentions it. */
const NEXT_DOOR = FAKE_TARGETS[0]!;
const NEXT_DOOR_VILLAGE = { id: 4168, name: 'Wioska barbarzyńska', x: 483, y: 542 };

/**
 * A scout's look at NEXT_DOOR: 1 200 to take, more than all the infantry carries (1 075), and
 * no wall.
 */
function scouted(id: number, at: Date): FakeReport {
  return {
    id,
    at,
    target: NEXT_DOOR,
    sent: { spy: 1 },
    spy: {
      resources: { wood: 400, stone: 400, iron: 400 },
      buildings: { wood: 1, stone: 1, iron: 1, storage: 3, hide: 1 },
    },
  };
}

/** The whole infantry, and a scout: what NEXT_DOOR gets once a scout has seen it. */
/** The whole infantry: no scout goes with a raid. */
const INFANTRY = { spear: 28, sword: 25 };

function fakeGame(details: Partial<FakeGame> = {}): FakeGame {
  return {
    playerId: 7,
    village: WARSCHAU,
    home: { spear: 28, sword: 25, spy: 4, light: 13, knight: 1 },
    commands: [],
    reports: [],
    // The village is in its church's range, so its troops fight at full strength.
    church: { villages: [WARSCHAU.id] },
    ...details,
  };
}

function player(game = fakeGame()) {
  return {
    username: 'Gracz_1',
    password: 'tajne',
    worlds: [{ id: 'pl236', name: 'Świat 236' }],
    game,
  };
}

async function ready(account: ReturnType<typeof player>): Promise<Harness> {
  const h = await startHarness([account]);
  await h.addAccount(account);
  await h.app.mirror.checkAll();
  return h;
}

const sendJson = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

async function farming(h: Harness) {
  return FarmingSchema.parse(await (await h.request('/api/game/pl236/farming')).json());
}

/** Turns the loop on and waits until its first cycle is over and the loop has taken it in. */
async function runCycle(h: Harness, mode: CycleMode) {
  const response = await h.request(
    '/api/game/pl236/farming',
    sendJson('PUT', { username: 'Gracz_1', mode }),
  );
  expect(response.status).toBe(200);
  await expect
    .poll(async () => (await farming(h)).accounts[0]?.status.lastCycle?.runId, {
      timeout: 60_000,
    })
    .toBeTypeOf('string');
  return (await farming(h)).accounts[0]!;
}

async function eventsOf(h: Harness, runId: string): Promise<RunEvent[]> {
  return (await readJsonLines(runPaths(dataPaths(h.dataDir), runId).eventsFile)) as RunEvent[];
}

/** The cycle's decision log. */
async function farmLog(h: Harness, runId: string) {
  const file = `${runPaths(dataPaths(h.dataDir), runId).dir}/farm.json`;
  return JSON.parse(await readFile(file, 'utf8')) as {
    mode: string;
    situation: {
      pool: Record<string, number>;
      farmable: number;
      faith: boolean;
      morale: Record<string, number>;
      outOfRange: unknown[];
      playerAttack: number;
    };
    model: { barbarianWall: number };
    plan: {
      attacks: {
        village: { id: number };
        units: Record<string, number>;
        kind?: string;
        lossesAtWorstLuck: object | null;
      }[];
    };
    attempts: { outcome: string; plannedOneWaySeconds: number }[];
    next: { at: string; reason: string };
    error: unknown;
  };
}

function logKeys(events: RunEvent[]): string[] {
  return events.flatMap((event) => (event.type === 'log' ? [event.message.key] : []));
}

describe('farming', () => {
  it('takes each attack as far as the confirmation page in a dry run, and sends nothing', async () => {
    // A village of 539 points, on a world whose attacks on players take 1% of them.
    const account = player(fakeGame({ reports: [scouted(400, new Date())], points: 539 }));
    harness = await ready(account);

    const { status, recent } = await runCycle(harness, 'dry');

    expect(status).toMatchObject({
      mode: 'dry',
      state: 'waiting',
      error: null,
      lastCycle: { mode: 'dry', outcome: 'completed', sent: 0, tried: 1, skipped: 0 },
    });
    // Nothing went: the game has no new command, and its "Wyślij atak" was never pressed.
    expect(account.game.sent ?? []).toEqual([]);
    expect(account.game.home).toEqual({ spear: 28, sword: 25, spy: 4, light: 13, knight: 1 });
    expect(harness.site.gameRequests).toContain(
      `POST village=${WARSCHAU.id}&screen=place&try=confirm`,
    );
    expect(harness.site.gameRequests.some((query) => query.includes('action=command'))).toBe(false);
    // The confirmation page isn't left open: the tab rests on Druid's own page, counting
    // down to the next cycle, and nothing more was asked of the game.
    const tab = harness.contexts.at(-1)!.pages()[0]!;
    expect(await tab.title()).toBe('Druid – nie używaj tej karty');
    expect(await tab.locator('#next').textContent()).toMatch(
      /^Następne zadanie o \d{2}:\d{2}:\d{2}, za \d+:\d{2}:\d{2}\.$/,
    );
    expect(harness.site.gameRequests.at(-1)).toBe(
      `POST village=${WARSCHAU.id}&screen=place&try=confirm`,
    );
    expect(recent).toEqual([
      expect.objectContaining({
        outcome: 'dry',
        reason: null,
        commandId: null,
        // The game's own figures: one square at the miecznik's 22 minutes. The infantry picks
        // first, and the village is close.
        confirmation: { playerId: 0, durationSeconds: 1320, morale: 100, strength: 100 },
        attack: expect.objectContaining({
          village: NEXT_DOOR_VILLAGE,
          units: INFANTRY,
          firstVisit: false,
          wall: 0,
          buildingsKnown: true,
        }) as unknown,
      }),
    ]);
    // The units tried count as out until they would be back: 44 minutes there and back.
    const nextAt = Date.parse(status.nextAt!);
    const triedAt = Date.parse(recent[0]!.at);
    expect(nextAt - triedAt).toBeGreaterThanOrEqual(44 * 60_000);
    expect(nextAt - triedAt).toBeLessThan(45 * 60_000);
    expect(status.nextReason).toEqual({
      key: 'farm.nextReason.return',
      params: { village: 'Wioska barbarzyńska (483|542)' },
    });

    const runId = status.lastCycle!.runId;
    expect(logKeys(await eventsOf(harness, runId))).toEqual(
      expect.arrayContaining(['logs.farmPlanned', 'logs.attackTried', 'logs.nextCycle']),
    );
    const log = await farmLog(harness, runId);
    expect(log).toMatchObject({
      mode: 'dry',
      situation: {
        pool: { spear: 28, sword: 25, spy: 4, light: 13, knight: 1 },
        faith: true,
        // No player is whitelisted; an attack on one would take at least 5 of population.
        morale: {},
        outOfRange: [],
        playerAttack: 5,
      },
      attempts: [{ outcome: 'dry', plannedOneWaySeconds: 1320 }],
      next: { reason: 'return' },
      error: null,
    });
    expect(log.plan.attacks).toEqual([
      expect.objectContaining({ units: INFANTRY, lossesAtWorstLuck: {} }),
    ]);
    expect(log.plan.attacks[0]?.kind).toBeUndefined();
  });

  it('sends the attack, and keeps what its report says it brought back', async () => {
    // Infantry only: nothing else is home to go before it is back.
    const account = player(
      fakeGame({ home: { spear: 28, sword: 25, spy: 4 }, reports: [scouted(400, new Date())] }),
    );
    harness = await ready(account);

    const { status, recent } = await runCycle(harness, 'live');

    expect(status.lastCycle).toMatchObject({ mode: 'live', outcome: 'completed', sent: 1 });
    // Sending took it to the rally point, so the cycle ends there without opening it again.
    const requests = harness.site.gameRequests;
    expect(requests.slice(requests.findIndex((query) => query.includes('action=command')))).toEqual(
      [
        `POST village=${WARSCHAU.id}&screen=place&action=command`,
        `village=${WARSCHAU.id}&screen=place`,
      ],
    );
    const [sent] = account.game.sent ?? [];
    const party = INFANTRY;
    expect(sent).toMatchObject({ type: 'attack', target: NEXT_DOOR, units: party });
    expect(account.game.home).toMatchObject({ spear: 0, sword: 0, spy: 4 });
    expect(recent).toEqual([
      expect.objectContaining({
        outcome: 'sent',
        commandId: sent!.id,
        arrivesAt: sent!.arrivesAt.toISOString(),
        confirmation: expect.objectContaining({ playerId: 0, durationSeconds: 1320 }) as unknown,
        report: null,
      }),
    ]);
    // The attack is among the movements at once, and the units sent no longer at home.
    const world = GameWorldSchema.parse(await (await harness.request('/api/game/pl236')).json());
    expect(world.accounts[0]?.commands).toEqual([
      expect.objectContaining({ id: sent!.id, type: 'attack', target: NEXT_DOOR_VILLAGE }),
    ]);
    expect(world.accounts[0]?.villages[0]?.home).toEqual({ spy: 4 });
    // Back when the troops are: 22 minutes there, 22 back.
    expect(Date.parse(status.nextAt!) - sent!.arrivesAt.getTime()).toBeGreaterThanOrEqual(
      1_320_000,
    );
    expect(status.nextReason?.key).toBe('farm.nextReason.return');

    // The battle is over: its report comes, and the next read takes it in.
    await harness.request(
      '/api/game/pl236/farming',
      sendJson('PUT', { username: 'Gracz_1', mode: 'off' }),
    );
    account.game.reports.push({
      id: 500,
      at: sent!.arrivesAt,
      target: NEXT_DOOR,
      sent: party,
      loot: { wood: 60, stone: 50, iron: 40, capacity: 1075 },
      spy: { resources: null, buildings: { wood: 3, stone: 3, iron: 3, storage: 4, wall: 1 } },
    });
    await harness.readGame('Gracz_1');

    const [attempt] = (await farming(harness)).accounts[0]!.recent;
    expect(attempt?.report).toEqual({
      id: 500,
      at: sent!.arrivesAt.toISOString(),
      carried: 150,
      capacity: 1075,
      lost: {},
    });
    // For the stats: what the loop could farm with after sending, at home or out, and then,
    // turned off, that it stopped.
    expect(harness.app.games.store('pl236').farmSamples('Gracz_1')).toEqual([
      expect.objectContaining({
        allotted: { spear: 28, sword: 25, spy: 4 },
        out: party,
      }),
      expect.objectContaining({ allotted: {}, out: {} }),
    ]);
    const stats = FarmStatsSchema.parse(
      await (await harness.request('/api/game/pl236/stats')).json(),
    );
    expect(stats.accounts.map((account) => account.username)).toEqual(['Gracz_1']);
    expect(stats.accounts[0]?.days.length).toBeGreaterThan(0);
  });

  it('sends a lone scout to a village never seen, and raids it once the scout has reported', async () => {
    // Only scouts at home.
    const account = player(fakeGame({ home: { spy: 4 } }));
    harness = await ready(account);

    const { status, recent } = await runCycle(harness, 'live');

    // No report mentions the village: a zwiadowca goes to look, at 9 minutes a square.
    expect(status.lastCycle).toMatchObject({ mode: 'live', outcome: 'completed', sent: 1 });
    const [sent] = account.game.sent ?? [];
    expect(sent).toMatchObject({ type: 'attack', target: NEXT_DOOR, units: { spy: 1 } });
    expect(account.game.home).toEqual({ spy: 3 });
    expect(recent).toEqual([
      expect.objectContaining({
        outcome: 'sent',
        confirmation: expect.objectContaining({ playerId: 0, durationSeconds: 540 }) as unknown,
        attack: expect.objectContaining({
          kind: 'scout',
          firstVisit: true,
          expected: 0,
        }) as unknown,
      }),
    ]);
    expect(logKeys(await eventsOf(harness, status.lastCycle!.runId))).toContain('logs.scoutSent');
    // Its homecoming wakes the loop: the report it brings makes the village worth a raid.
    expect(status.nextReason).toEqual({
      key: 'farm.nextReason.return',
      params: { village: 'Wioska barbarzyńska (483|542)' },
    });

    await harness.request(
      '/api/game/pl236/farming',
      sendJson('PUT', { username: 'Gracz_1', mode: 'off' }),
    );
    account.game.reports.push(scouted(500, sent!.arrivesAt));
    // The infantry is home again.
    account.game.home = { ...account.game.home, spear: 28, sword: 25 };
    await harness.readGame('Gracz_1');

    const [attempt] = (await farming(harness)).accounts[0]!.recent;
    expect(attempt?.report).toEqual({
      id: 500,
      at: sent!.arrivesAt.toISOString(),
      carried: 0,
      capacity: 0,
      lost: {},
    });
    const plan = GamePlanSchema.parse(await (await harness.request('/api/game/pl236/plan')).json());
    expect(plan.accounts[0]?.plan?.attacks).toEqual([
      expect.objectContaining({
        group: 'slow',
        village: NEXT_DOOR_VILLAGE,
        firstVisit: false,
        buildingsKnown: true,
        units: INFANTRY,
      }),
    ]);
  });

  describe('relic hunting', () => {
    /** A moment in Polish time, as the treasury writes it: "2026-11-30 09:35:33". */
    const polishTime = (at = new Date()) =>
      at.toLocaleString('sv-SE', { timeZone: 'Europe/Warsaw' });

    /** The village's farming limits, set once its game has been read. */
    async function limit(h: Harness, limits: Record<string, number>) {
      await h.readGame('Gracz_1');
      const saved = await h.request(
        `/api/game/pl236/villages/${WARSCHAU.id}/limits`,
        sendJson('PUT', { limits }),
      );
      expect(await saved.json()).toEqual({ limits });
    }

    async function hunting(h: Harness) {
      const settings = defaultSettings();
      const response = await h.request(
        '/api/settings',
        sendJson('PUT', { ...settings, farming: { ...settings.farming, relicHunting: true } }),
      );
      expect(response.status).toBe(200);
    }

    it('counts today’s relics in the treasury, and makes one attack big enough for one', async () => {
      // A village of 746 needs 38 for a chance at a relic. The rycerz and 13 lekkich (62) get
      // there in 10 minutes with more than the whole infantry (53) carries in 22: of the two,
      // they bring the most for the time away.
      const account = player(
        fakeGame({ population: 746, relics: [], reports: [scouted(400, new Date())] }),
      );
      harness = await ready(account);
      await hunting(harness);

      const { status, recent } = await runCycle(harness, 'dry');

      expect(harness.site.gameRequests.some((query) => query.includes('screen=relic_system'))).toBe(
        true,
      );
      expect(recent).toEqual([
        expect.objectContaining({
          attack: expect.objectContaining({
            units: { knight: 1, light: 13 },
            relic: true,
          }) as unknown,
        }),
      ]);
      expect(logKeys(await eventsOf(harness, status.lastCycle!.runId))).toContain(
        'logs.relicsFound',
      );
      const plan = GamePlanSchema.parse(
        await (await harness.request('/api/game/pl236/plan')).json(),
      );
      expect(plan.accounts[0]?.plan?.relics).toEqual({
        found: 0,
        limit: 2,
        population: 746,
        needed: 38,
        onTheWay: false,
        // The scout's battle came before Druid first read the village's population.
        tries: null,
        gathering: null,
      });
    });

    it('counts the tries it took to find a relic, once it knows the village’s population', async () => {
      // A village of 746 needs 38 for a chance at a relic.
      const game = fakeGame({ population: 746, relics: [], reports: [] });
      harness = await ready(player(game));
      await hunting(harness);
      await harness.readGame('Gracz_1');
      // Then, a second apart: a raid too small, one with a chance, and one that found a relic.
      const first = Math.ceil(Date.now() / 1000) * 1000 + 1000;
      const at = (seconds: number) => new Date(first + seconds * 1000 + 100);
      const battle = (id: number, seconds: number, light: number): FakeReport => ({
        id,
        at: at(seconds),
        target: NEXT_DOOR,
        sent: { light },
        loot: { wood: 0, stone: 0, iron: 0, capacity: light * 80 },
      });
      game.reports.push(battle(401, 0, 2), battle(402, 1, 10), battle(403, 2, 10));
      game.relics?.push({ id: 9, acquiredAt: polishTime(at(2)), discoveredBy: 7 });

      await runCycle(harness, 'dry');

      const stats = FarmStatsSchema.parse(
        await (await harness.request('/api/game/pl236/stats')).json(),
      );
      expect(stats.accounts[0]?.relics).toEqual([
        { name: 'Tandetna włócznia', at: at(2).toISOString(), tries: 2 },
      ]);
      const plan = GamePlanSchema.parse(
        await (await harness.request('/api/game/pl236/plan')).json(),
      );
      expect(plan.accounts[0]?.plan?.relics).toMatchObject({
        found: 1,
        tries: { count: 0, sinceFind: true },
      });
    });

    it('makes it of the units the user lets farm', async () => {
      const account = player(
        fakeGame({ population: 746, relics: [], reports: [scouted(400, new Date())] }),
      );
      harness = await ready(account);
      await hunting(harness);
      // Only the infantry may farm.
      await limit(harness, { light: 0, knight: 0 });

      const { recent } = await runCycle(harness, 'dry');

      expect(recent).toEqual([
        expect.objectContaining({
          attack: expect.objectContaining({ units: INFANTRY, relic: true }) as unknown,
        }),
      ]);
    });

    it('says so when the units it may farm with can’t make one, and farms as usual', async () => {
      const account = player(
        fakeGame({ population: 746, relics: [], reports: [scouted(400, new Date())] }),
      );
      harness = await ready(account);
      await hunting(harness);
      // No infantry, and five lekkich with the rycerz: 30 of the 38.
      await limit(harness, { spear: 0, sword: 0, light: 5 });

      const { recent } = await runCycle(harness, 'dry');

      expect(recent).toHaveLength(1);
      expect(recent[0]?.attack.relic).toBeUndefined();
      const plan = GamePlanSchema.parse(
        await (await harness.request('/api/game/pl236/plan')).json(),
      );
      expect(plan.accounts[0]?.plan?.relics).toMatchObject({ found: 0, gathering: null });
    });

    it('looks for no more once the day’s two are found', async () => {
      const today = polishTime();
      const account = player(
        fakeGame({
          population: 746,
          relics: [
            { id: 1, acquiredAt: today, discoveredBy: 7 },
            { id: 2, acquiredAt: today, discoveredBy: 7 },
          ],
          reports: [scouted(400, new Date())],
        }),
      );
      harness = await ready(account);
      await hunting(harness);

      const { recent } = await runCycle(harness, 'dry');

      expect(recent).toEqual([
        expect.objectContaining({
          attack: expect.objectContaining({ units: INFANTRY }) as unknown,
        }),
      ]);
      expect(recent[0]?.attack.relic).toBeUndefined();
      const plan = GamePlanSchema.parse(
        await (await harness.request('/api/game/pl236/plan')).json(),
      );
      expect(plan.accounts[0]?.plan?.relics).toMatchObject({ found: 2, limit: 2 });
    });
  });

  it('leaves out a village the confirmation page shows a player has taken', async () => {
    // The map still has it as barbarian; the game knows better.
    const account = player(fakeGame({ targets: [{ ...NEXT_DOOR, playerId: 99 }] }));
    harness = await ready(account);

    const { status, recent } = await runCycle(harness, 'live');

    expect(status.lastCycle).toMatchObject({ sent: 0, skipped: 1 });
    expect(account.game.sent ?? []).toEqual([]);
    expect(recent[0]).toMatchObject({
      outcome: 'skipped',
      reason: { key: 'farm.reason.ownerChanged' },
      confirmation: { playerId: 99 },
    });
    // It stays out of the plan for a while, until the map shows the new owner.
    const plan = GamePlanSchema.parse(await (await harness.request('/api/game/pl236/plan')).json());
    expect(plan.accounts[0]?.plan?.attacks).toEqual([]);
    expect(logKeys(await eventsOf(harness, status.lastCycle!.runId))).toContain(
      'logs.attackSkipped',
    );
  });

  it('plans within the units the user lets farm', async () => {
    const account = player(fakeGame({ reports: [scouted(400, new Date())] }));
    harness = await ready(account);
    await harness.readGame('Gracz_1');

    const limits = { spear: 0, sword: 0, light: 3 };
    const saved = await harness.request(
      `/api/game/pl236/villages/${WARSCHAU.id}/limits`,
      sendJson('PUT', { limits }),
    );
    expect(await saved.json()).toEqual({ limits });

    // No infantry may farm, and only three lekkich: the rycerz goes too, for the load.
    const plan = GamePlanSchema.parse(await (await harness.request('/api/game/pl236/plan')).json());
    expect(plan.accounts[0]?.plan?.attacks.map((attack) => attack.units)).toEqual([
      { light: 3, knight: 1 },
    ]);
    const world = GameWorldSchema.parse(await (await harness.request('/api/game/pl236')).json());
    expect(world.accounts[0]?.limits).toEqual({ [WARSCHAU.id]: limits });
  });

  it('waits for the player to solve the game’s bot check, then carries on', async () => {
    const account = player(fakeGame({ botCheck: true }));
    harness = await ready(account);
    const opened = harness.nextBrowser();

    await harness.request(
      '/api/game/pl236/farming',
      sendJson('PUT', { username: 'Gracz_1', mode: 'live' }),
    );
    const window = await opened;
    await expect
      .poll(() => harness!.app.controller.status.currentStep?.key, { timeout: 30_000 })
      .toBe('steps.waitForBotCheck');
    expect(account.game.sent ?? []).toEqual([]);
    // The player solves it in Druid's tab; the game reloads the page.
    account.game.botCheck = false;
    await window.pages()[0]!.reload();

    await expect.poll(() => account.game.sent?.length ?? 0, { timeout: 60_000 }).toBe(1);
    const { status } = (await farming(harness)).accounts[0]!;
    expect(status).toMatchObject({ mode: 'live', error: null });
  });

  it('waits for a check the game asks for as a quest, says where it is, and notices it solved', async () => {
    const account = player(
      fakeGame({
        home: { spear: 28, sword: 25, spy: 4 },
        reports: [scouted(400, new Date())],
        botCheck: 'pending',
      }),
    );
    harness = await ready(account);
    const opened = harness.nextBrowser();

    await harness.request(
      '/api/game/pl236/farming',
      sendJson('PUT', { username: 'Gracz_1', mode: 'live' }),
    );
    const window = await opened;
    await expect
      .poll(() => harness!.app.controller.status.currentStep?.key, { timeout: 30_000 })
      .toBe('steps.waitForBotCheck');
    expect(account.game.sent ?? []).toEqual([]);
    const runId = harness.app.controller.status.runId!;
    expect(logKeys(await eventsOf(harness, runId))).toContain('logs.botCheckQuest');
    // Solved in the quest's dialog: the game takes the quest away, and reloads nothing.
    account.game.botCheck = false;
    // (As text: these tests have no browser types.)
    await window.pages()[0]!.evaluate("document.getElementById('botprotection_quest')?.remove()");

    await expect.poll(() => account.game.sent?.length ?? 0, { timeout: 60_000 }).toBe(1);
  });

  it('turns itself off when the player closes the window instead of solving the check', async () => {
    const account = player(fakeGame({ botCheck: true }));
    harness = await ready(account);
    const opened = harness.nextBrowser();

    await harness.request(
      '/api/game/pl236/farming',
      sendJson('PUT', { username: 'Gracz_1', mode: 'live' }),
    );
    const window = await opened;
    await expect
      .poll(() => harness!.app.controller.status.currentStep?.key, { timeout: 30_000 })
      .toBe('steps.waitForBotCheck');
    await window.close();

    await expect
      .poll(async () => (await farming(harness!)).accounts[0]?.status.mode, { timeout: 30_000 })
      .toBe('off');
    const { status } = (await farming(harness)).accounts[0]!;
    expect(status.error).toEqual({ key: 'errors.farmBotCheck' });
    expect(account.game.sent ?? []).toEqual([]);
  });

  it('stops before its next attack once turned off, leaving its tab on the game', async () => {
    // Two barbarian villages next door, so the first cycle plans two attacks.
    const second = { id: 4169, name: 'Wioska barbarzyńska', x: 485, y: 542, playerId: 0 };
    const account = player(fakeGame({ targets: [...FAKE_TARGETS, second] }));
    harness = await ready(account);
    // The player turns farming off as soon as the first attack has gone.
    account.game.onSent = () => harness?.app.farm.setMode('pl236', 'Gracz_1', 'off');

    const { status, recent } = await runCycle(harness, 'live');

    expect(status).toMatchObject({ mode: 'off', state: 'off', nextAt: null, error: null });
    expect(account.game.sent).toHaveLength(1);
    expect(recent.map((attempt) => attempt.outcome)).toEqual(['sent']);
    const events = await eventsOf(harness, status.lastCycle!.runId);
    expect(logKeys(events)).toContain('logs.farmTurnedOff');
    // The player may be about to look at the game in Druid's tab: it doesn't rest.
    expect(
      events.some((event) => event.type === 'step_started' && event.step.key === 'steps.rest'),
    ).toBe(false);
  });
});
