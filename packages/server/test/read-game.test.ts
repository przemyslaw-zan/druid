import {
  GamePlanSchema,
  GameWorldSchema,
  VillageReportsSchema,
  type RunEvent,
} from '@druid/shared';
import type { BrowserContext, Page } from 'playwright-core';
import { afterEach, describe, expect, it } from 'vitest';
import { dataPaths, runPaths } from '../src/storage/paths';
import { returnOf, type FakeCommand, type FakeGame, type FakeReport } from './fake-game';
import { startHarness, type Harness } from './harness';
import { readJsonLines } from './helpers';

let harness: Harness | undefined;

afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

const WARSCHAU = { id: 377, name: 'Warschau', x: 484, y: 542 };
const barbarian = (id: number, x: number, y: number) => ({
  id,
  name: 'Wioska barbarzyńska',
  x,
  y,
});
const NEAR = barbarian(4762, 480, 541);
const SCOUTED = barbarian(1294, 484, 544);
/** The fake map's barbarian village; no report of the fake game mentions it. */
const NEXT_DOOR = barbarian(4168, 483, 542);

const ATTACK: FakeCommand = {
  id: 1047522325,
  type: 'attack',
  target: NEAR,
  departedAt: new Date('2026-11-27T13:56:25.000Z'),
  arrivesAt: new Date('2026-11-27T15:27:07.472Z'),
  units: { spear: 10, sword: 5, spy: 1 },
};
const RETURN: FakeCommand = {
  id: 1047500001,
  type: 'return',
  target: SCOUTED,
  departedAt: new Date('2026-11-27T14:40:27.000Z'),
  arrivesAt: new Date('2026-11-27T15:10:00.250Z'),
  units: { light: 5 },
};

function report(id: number, minutes: number, details: Partial<FakeReport> = {}): FakeReport {
  return {
    id,
    at: new Date(Date.UTC(2026, 10, 27, 8, minutes, 7, 542)),
    target: NEAR,
    sent: { spear: 10, sword: 5 },
    loot: { wood: 94, stone: 94, iron: 14, capacity: 325 },
    ...details,
  };
}

/** Thirteen reports in "Nowe Raporty", two pages of them, and one in another folder (left alone). */
function fakeGame(): FakeGame {
  return {
    playerId: 7,
    village: WARSCHAU,
    population: 746,
    home: { spear: 28, sword: 25, spy: 4, light: 13, knight: 1 },
    commands: [ATTACK, RETURN],
    reports: [
      ...Array.from({ length: 10 }, (_, i) => report(100 + i, i)),
      report(110, 10, {
        target: SCOUTED,
        sent: { spy: 1 },
        loot: undefined,
        spy: { resources: { wood: 2, stone: 13, iron: 2 }, buildings: { wood: 1, storage: 3 } },
      }),
      // No scout went: what is left there stays unknown.
      report(111, 11, { target: SCOUTED }),
      report(112, 12, {
        target: SCOUTED,
        sent: { spear: 10, sword: 5, spy: 1 },
        loot: { wood: 1200, stone: 300, iron: 150, capacity: 1650 },
        spy: { resources: null, buildings: { wood: 2, stone: 1, storage: 3, hide: 1 } },
      }),
      report(90, -60, { folder: 4800 }),
    ],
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

async function gameWorld(h: Harness) {
  return GameWorldSchema.parse(await (await h.request('/api/game/pl236')).json());
}

async function reportsOn(h: Harness, villageId: number) {
  const response = await h.request(`/api/game/pl236/villages/${villageId}/reports`);
  return VillageReportsSchema.parse(await response.json()).reports;
}

async function eventsOf(h: Harness, runId: string): Promise<RunEvent[]> {
  const { eventsFile } = runPaths(dataPaths(h.dataDir), runId);
  return (await readJsonLines(eventsFile)) as RunEvent[];
}

function stepsOf(events: RunEvent[]): string[] {
  return events.flatMap((event) => (event.type === 'step_started' ? [event.step.key] : []));
}

/** The page of a browser, once Druid waits there for the player to solve the bot check. */
async function botCheckWindow(h: Harness, context: BrowserContext): Promise<Page> {
  const page = context.pages()[0] ?? (await context.waitForEvent('page'));
  await expect
    .poll(() => h.app.controller.status.currentStep?.key, { timeout: 30_000 })
    .toBe('steps.waitForBotCheck');
  return page;
}

describe('reading the game', () => {
  it('reads the units, the troop movements and every report of an added account', async () => {
    const account = player();
    harness = await startHarness([account]);
    await harness.addAccount(account);

    const status = await harness.readGame('Gracz_1');

    expect(status.lastRun).toMatchObject({
      outcome: 'completed',
      title: { key: 'runs.readGame', params: { world: 'Świat 236' } },
    });
    const world = await gameWorld(harness);
    expect(world.config?.units.map((unit) => unit.id)).toContain('knight');
    expect(world.accounts).toEqual([
      {
        username: 'Gracz_1',
        readAt: expect.any(String) as string,
        villages: [
          {
            village: WARSCHAU,
            home: { spear: 28, sword: 25, spy: 4, light: 13, knight: 1 },
            // pl236 has churches, and this village has none in range: half strength.
            faith: false,
            // As the game's own data on the rally point counts it.
            population: 746,
            points: null,
            readAt: expect.any(String) as string,
          },
        ],
        // Soonest first.
        commands: [
          {
            id: RETURN.id,
            type: 'return',
            villageId: 377,
            target: SCOUTED,
            targetPlayerId: 0,
            departedAt: '2026-11-27T14:40:27.000Z',
            arrivesAt: '2026-11-27T15:10:00.250Z',
            returnsAt: null,
            units: { light: 5 },
          },
          {
            id: ATTACK.id,
            type: 'attack',
            villageId: 377,
            target: NEAR,
            targetPlayerId: 0,
            departedAt: '2026-11-27T13:56:25.000Z',
            arrivesAt: '2026-11-27T15:27:07.472Z',
            // The game shows it to the second.
            returnsAt: new Date(Math.floor(returnOf(ATTACK).getTime() / 1000) * 1000).toISOString(),
            units: { spear: 10, sword: 5, spy: 1 },
          },
        ],
        limits: { 377: {} },
      },
    ]);

    expect((await reportsOn(harness, NEAR.id)).map((saved) => saved.id)).toEqual([
      109, 108, 107, 106, 105, 104, 103, 102, 101, 100,
    ]);
    // Only "Nowe Raporty" is read: not the report filed in another folder.
    expect(harness.site.gameRequests.some((query) => query.includes('group_id=4800'))).toBe(false);
    const [scouted, unscouted, scoutingOnly] = await reportsOn(harness, SCOUTED.id);
    expect(scouted).toMatchObject({
      id: 112,
      at: '2026-11-27T08:12:07.542Z',
      loot: { resources: { wood: 1200, stone: 300, iron: 150 }, carried: 1650, capacity: 1650 },
      spy: {
        resources: { wood: 0, stone: 0, iron: 0 },
        buildings: { wood: 2, stone: 1, storage: 3, hide: 1 },
      },
    });
    expect(unscouted).toMatchObject({ id: 111, spy: null });
    expect(scoutingOnly).toMatchObject({
      id: 110,
      loot: null,
      spy: { resources: { wood: 2, stone: 13, iron: 2 } },
    });

    const events = await eventsOf(harness, status.lastRun!.runId);
    expect(stepsOf(events)).toEqual([
      'steps.readWorldConfig',
      'steps.launchBrowser',
      'steps.enterWorld',
      'steps.readVillage',
      'steps.readReports',
      'steps.rest',
    ]);
    // Its tab then rests on Druid's own page, marked for the player to keep out, with
    // the game, and Druid, a click away in a new tab. No farming waits: no countdown.
    const tab = harness.contexts.at(-1)!.pages()[0]!;
    expect(tab.url()).toBe('about:blank');
    expect(await tab.title()).toBe('Druid – nie używaj tej karty');
    const game = tab.getByRole('link', { name: 'Otwórz Plemiona w nowej karcie' });
    expect(await game.getAttribute('href')).toBe(`${harness.site.url}game.php?screen=overview`);
    expect(await game.getAttribute('target')).toBe('_blank');
    expect(
      await tab.getByRole('link', { name: 'Otwórz Druida w nowej karcie' }).getAttribute('href'),
    ).toBe(`${harness.app.url}/`);
    expect(await tab.locator('#next').count()).toBe(0);
    expect(events).toContainEqual(
      expect.objectContaining({ message: { key: 'logs.newReports', params: { count: 13 } } }),
    );
  });

  it('reads from the church’s page which villages fight with faith', async () => {
    const account = player({ ...fakeGame(), church: { villages: [WARSCHAU.id] } });
    harness = await startHarness([account]);
    await harness.addAccount(account);

    const status = await harness.readGame('Gracz_1');

    expect((await gameWorld(harness)).accounts[0]?.villages[0]?.faith).toBe(true);
    expect(stepsOf(await eventsOf(harness, status.lastRun!.runId))).toContain('steps.readChurches');
    expect(harness.site.gameRequests).toContain(`village=${WARSCHAU.id}&screen=church_f`);
  });

  it('opens only new reports and new troop movements the next time', async () => {
    const account = player();
    harness = await startHarness([account]);
    await harness.addAccount(account);
    await harness.readGame('Gracz_1');
    const later: FakeCommand = {
      ...ATTACK,
      id: 1047600002,
      arrivesAt: new Date('2026-11-27T16:00:00.000Z'),
    };
    account.game.commands = [ATTACK, later];
    account.game.reports.push(report(113, 13));
    harness.site.gameRequests.length = 0;

    const status = await harness.readGame('Gracz_1');

    expect(status.lastRun?.outcome).toBe('completed');
    const opened = harness.site.gameRequests.map((query) => new URLSearchParams(query));
    expect(opened.flatMap((query) => query.get('view') ?? [])).toEqual(['113']);
    expect(
      opened.flatMap((query) => (query.get('screen') === 'info_command' ? query.get('id') : [])),
    ).toEqual([String(later.id)]);
    const [own] = (await gameWorld(harness)).accounts;
    expect(own?.commands.map((command) => command.id)).toEqual([ATTACK.id, later.id]);
    expect(stepsOf(await eventsOf(harness, status.lastRun!.runId))).not.toContain(
      'steps.readWorldConfig',
    );
  });

  it('knows an attack on its way back without opening its page again', async () => {
    const account = player();
    harness = await startHarness([account]);
    await harness.addAccount(account);
    await harness.readGame('Gracz_1');
    // The battle is over: the same command is the troops coming back, due when it said.
    const back = returnOf(ATTACK);
    account.game.commands = [
      { ...ATTACK, type: 'return', departedAt: ATTACK.arrivesAt, arrivesAt: back },
      RETURN,
    ];
    harness.site.gameRequests.length = 0;

    await harness.readGame('Gracz_1');

    const opened = harness.site.gameRequests.map((query) => new URLSearchParams(query));
    expect(opened.some((query) => query.get('screen') === 'info_command')).toBe(false);
    const [own] = (await gameWorld(harness)).accounts;
    expect(own?.commands.find((command) => command.id === ATTACK.id)).toMatchObject({
      type: 'return',
      target: NEAR,
      departedAt: ATTACK.arrivesAt.toISOString(),
      arrivesAt: back.toISOString(),
      returnsAt: null,
      units: ATTACK.units,
    });
  });

  it('asks for the account to be added again once its login has expired', async () => {
    const account = player();
    harness = await startHarness([account]);
    await harness.addAccount(account);
    harness.site.logOutEveryone();

    const status = await harness.readGame('Gracz_1');

    expect(status.lastRun).toMatchObject({
      outcome: 'failed',
      error: { key: 'errors.loggedOut', params: { username: 'Gracz_1' } },
    });
    expect((await gameWorld(harness)).accounts[0]?.readAt).toBeNull();
  });
});

describe('the farming plan', () => {
  it('plans from what was read: a lone scout to the barbarian village never seen', async () => {
    const account = player({ ...fakeGame(), church: { villages: [WARSCHAU.id] } });
    harness = await startHarness([account]);
    await harness.addAccount(account);
    await harness.readGame('Gracz_1');
    // The fake map has one barbarian village, (483|542), which no report mentions.
    await harness.app.mirror.checkAll();

    const plan = GamePlanSchema.parse(await (await harness.request('/api/game/pl236/plan')).json());

    const farm = plan.accounts[0]?.plan;
    expect(farm?.village).toEqual(WARSCHAU);
    expect(farm?.faith).toBe(true);
    // No scout has seen it: a lone scout goes, and no raid until it has reported.
    expect(farm?.attacks).toEqual([
      expect.objectContaining({
        kind: 'scout',
        village: NEXT_DOOR,
        firstVisit: true,
        buildingsKnown: false,
        units: { spy: 1 },
      }),
    ]);
    expect(farm?.scouting).toMatchObject({ villages: 1, due: 1 });
    // The world's real settings, read from interface.php: a zwiadowca takes 9 minutes a
    // square.
    const [scout] = farm?.attacks ?? [];
    expect(Date.parse(scout!.arrivesAt) - Date.parse(farm!.generatedAt)).toBe(9 * 60_000);
  });

  it('plans at half strength where no church is in range', async () => {
    // A scout has seen the village next door, so a raid can go.
    const game = fakeGame();
    game.reports.push(
      report(113, 13, {
        target: NEXT_DOOR,
        sent: { spy: 1 },
        loot: undefined,
        spy: { resources: { wood: 80, stone: 80, iron: 80 }, buildings: { wood: 1, storage: 3 } },
      }),
    );
    const account = player(game);
    harness = await startHarness([account]);
    await harness.addAccount(account);
    await harness.readGame('Gracz_1');
    await harness.app.mirror.checkAll();

    const plan = GamePlanSchema.parse(await (await harness.request('/api/game/pl236/plan')).json());

    expect(plan.accounts[0]?.plan?.faith).toBe(false);
    // At half strength the infantry, which picks first, needs every miecznik to beat no wall
    // without losses; the other pikinierzy, who couldn't go without miecznicy, go along.
    const farm = plan.accounts[0]?.plan;
    expect(farm?.attacks).toEqual([
      expect.objectContaining({ group: 'slow', wall: 0, units: { spear: 28, sword: 25 } }),
    ]);
    // The world's real settings, read from interface.php: pikinierzy carry 25, miecznicy 15,
    // and a miecznik takes 22 minutes a square.
    const [raid] = farm?.attacks ?? [];
    expect(raid?.capacity).toBe(25 * 28 + 15 * 25);
    expect(Date.parse(raid!.arrivesAt) - Date.parse(farm!.generatedAt)).toBe(22 * 60_000);
  });
});

describe('the game’s bot check', () => {
  /** Starts reading the game, and waits until Druid waits for the player in its window. */
  async function readWithBotCheck(h: Harness) {
    const opening = h.nextBrowser();
    const response = await h.request('/api/game/pl236/read', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'Gracz_1' }),
    });
    expect(response.status).toBe(202);
    return botCheckWindow(h, await opening);
  }

  it('stops reading, and waits in Druid’s window for the player to solve it', async () => {
    const account = player({ ...fakeGame(), botCheck: true });
    harness = await startHarness([account]);
    await harness.addAccount(account);
    harness.site.gameRequests.length = 0;

    const window = await readWithBotCheck(harness);
    // The player solves it; the game then reloads the page.
    account.game.botCheck = false;
    await window.reload();
    await harness.app.controller.whenIdle();

    const { lastRun } = harness.app.controller.status;
    expect(lastRun).toMatchObject({ outcome: 'failed', error: { key: 'errors.botCheckSolved' } });
    // The game's window is visible: the player can see the check, and play in it. Druid
    // called them to it (in the app, its taskbar button flashes).
    expect(harness.launches.slice(-1)).toEqual([{ headless: false }]);
    expect(harness.attentions).toHaveLength(1);
    // Nothing was read once the check appeared.
    expect(harness.site.gameRequests.every((query) => query.startsWith('screen=overview'))).toBe(
      true,
    );
    const events = await eventsOf(harness, lastRun!.runId);
    expect(stepsOf(events)).toContain('steps.waitForBotCheck');
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'log', level: 'warn', message: { key: 'logs.botCheck' } }),
    );
  });

  it('gives up when the player closes the window instead', async () => {
    const account = player({ ...fakeGame(), botCheck: true });
    harness = await startHarness([account]);
    await harness.addAccount(account);

    const window = await readWithBotCheck(harness);
    await window.context().close();
    await harness.app.controller.whenIdle();

    expect(harness.app.controller.status.lastRun).toMatchObject({
      outcome: 'failed',
      error: { key: 'errors.botCheck' },
    });
  });
});

describe('Druid’s browser window', () => {
  it('stays open between tasks, and opens again once the player has closed it', async () => {
    const account = player();
    harness = await startHarness([account]);
    await harness.addAccount(account);
    const opened = harness.nextBrowser();

    await harness.readGame('Gracz_1');
    const window = await opened;
    await harness.readGame('Gracz_1');

    // One window for both reads (the other launch was the login window).
    expect(harness.launches).toHaveLength(2);
    // Druid's tab is in it, resting on its own page between the reads.
    const titles = await Promise.all(window.pages().map((page) => page.title()));
    expect(titles).toContain('Druid – nie używaj tej karty');
    await window.close();
    const status = await harness.readGame('Gracz_1');
    expect(status.lastRun?.outcome).toBe('completed');
    expect(harness.launches).toHaveLength(3);
  });

  it('works in a tab of its own and leaves the player’s tabs alone', async () => {
    const account = player();
    harness = await startHarness([account]);
    await harness.addAccount(account);
    const opened = harness.nextBrowser();
    await harness.readGame('Gracz_1');
    const window = await opened;
    const mine = await window.newPage();
    await mine.goto(`${harness.site.url}game.php?screen=overview`);

    await harness.readGame('Gracz_1');

    expect(mine.url()).toBe(`${harness.site.url}game.php?screen=overview`);
    expect(window.pages()).toHaveLength(2);
  });

  it('closes only Druid’s tab when Stop is pressed', async () => {
    const account = player({ ...fakeGame(), botCheck: true });
    harness = await startHarness([account]);
    await harness.addAccount(account);
    const opened = harness.nextBrowser();
    await harness.request('/api/game/pl236/read', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'Gracz_1' }),
    });
    const window = await opened;
    await botCheckWindow(harness, window);
    const mine = await window.newPage();

    await harness.request('/api/run/stop', { method: 'POST' });

    expect(harness.app.controller.status.lastRun?.outcome).toBe('stopped');
    expect(window.pages()).toEqual([mine]);
  });
});
