import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  defaultSettings,
  FarmingSchema,
  FarmStatsSchema,
  GamePlanSchema,
  message,
  SelectionResponseSchema,
  VillageReportsSchema,
} from '@druid/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { useTempDir } from '../../test/helpers';
import { RunController, type Job } from '../automation/controller';
import { FarmLoop } from '../automation/farm-loop';
import type { GameToRead } from '../automation/read-game';
import { GameStores } from '../game/game-store';
import { MapMirror } from '../map/map-mirror';
import { AccountStore } from '../storage/account-store';
import { dataPaths, runPaths } from '../storage/paths';
import { RunStore } from '../storage/run-store';
import { SelectionStore } from '../storage/selection-store';
import { SettingsStore } from '../storage/settings-store';
import { GameIcons } from '../storage/game-icons';
import { createApi } from './routes';

const tempDir = useTempDir();
const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

/** The API with its runs replaced by `job`, so no browser is involved. */
function setup({
  job = async () => {},
  uiDir,
  now,
}: { job?: Job; uiDir?: string; now?: () => Date } = {}) {
  const paths = dataPaths(tempDir());
  const settings = new SettingsStore(paths.settingsFile);
  const accounts = new AccountStore(paths.accountsFile, paths.profilesDir);
  const runStore = new RunStore(paths, (error) => {
    console.error(error);
  });
  const controller = new RunController({ settingsStore: settings, runStore });
  const mirror = new MapMirror({
    dir: paths.worldsDir,
    worlds: async () => (await accounts.list()).flatMap((a) => a.worlds.map((w) => w.id)),
  });
  const games = new GameStores(paths.gameDir);
  // The loop's cycles would only run `job`; the tests never wait an hour for one.
  const farm = new FarmLoop({
    controller,
    games,
    accounts,
    cycle: (target) => ({ title: message('runs.farm', { world: target.worldName }), job }),
    delays: { start: 3_600_000 },
  });
  cleanups.push(
    () => Promise.resolve(farm.close()),
    () => controller.stop(),
    () => mirror.stop(),
    () => Promise.resolve(games.close()),
  );
  const reads: GameToRead[] = [];
  const app = createApi({
    controller,
    settings,
    accounts,
    mirror,
    games,
    farm,
    selection: new SelectionStore(paths.selectionFile),
    icons: new GameIcons(paths.iconsDir),
    addAccount: () => ({ title: message('runs.addAccount'), job }),
    readGame: (target) => {
      reads.push(target);
      return { title: message('runs.readGame', { world: target.worldName }), job };
    },
    paths,
    uiDir,
    version: '1.2.3',
    now,
  });
  return { app, controller, paths, accounts, mirror, games, reads };
}

const sendJson = (method: string, body: unknown) => ({
  method,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

describe('API', () => {
  it('reports its health', async () => {
    const response = await setup().app.request('/api/health');

    expect(await response.json()).toEqual({ app: 'druid', version: '1.2.3' });
  });

  describe('settings', () => {
    it('serves the defaults before anything is saved', async () => {
      const response = await setup().app.request('/api/settings');

      expect(await response.json()).toEqual(defaultSettings());
    });

    it('saves valid settings', async () => {
      const { app } = setup();

      const saved = await app.request(
        '/api/settings',
        sendJson('PUT', { farming: { minimumHaul: 40 } }),
      );

      expect(saved.status).toBe(200);
      expect(await (await app.request('/api/settings')).json()).toEqual({
        ...defaultSettings(),
        farming: { ...defaultSettings().farming, minimumHaul: 40 },
      });
    });

    it('rejects invalid settings field by field, with translatable messages', async () => {
      const response = await setup().app.request(
        '/api/settings',
        sendJson('PUT', { language: 'xx', farming: { minimumHaul: 0 } }),
      );

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        error: { key: 'api.invalidRequest' },
        issues: [
          { path: 'language', message: { key: 'validation.invalid' } },
          { path: 'farming.minimumHaul', message: { key: 'validation.invalid' } },
        ],
      });
    });

    it('only accepts JSON', async () => {
      const response = await setup().app.request('/api/settings', {
        method: 'PUT',
        headers: { 'content-type': 'text/plain' },
        body: '{}',
      });

      expect(response.status).toBe(415);
      expect(await response.json()).toEqual({ error: { key: 'api.unsupportedMediaType' } });
    });

    it('explains a broken settings file', async () => {
      const { app, paths } = setup();
      await mkdir(path.dirname(paths.settingsFile), { recursive: true });
      await writeFile(paths.settingsFile, '{');

      const response = await app.request('/api/settings');

      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({
        error: { key: 'errors.settingsFileInvalid', params: { path: paths.settingsFile } },
      });
    });
  });

  describe('accounts', () => {
    it('lists saved accounts', async () => {
      const { app, accounts } = setup();
      const { profile } = accounts.newProfile();
      await accounts.save({ username: 'jan', worlds: [], profile });

      const response = await app.request('/api/accounts');

      expect(await response.json()).toEqual({
        accounts: [{ username: 'jan', addedAt: expect.any(String) as string, worlds: [], profile }],
      });
    });

    it('starts the login run, and refuses another one meanwhile', async () => {
      const { app, controller } = setup({ job: () => sleep(20) });

      const first = await app.request('/api/accounts', { method: 'POST' });
      const second = await app.request('/api/accounts', { method: 'POST' });

      expect(first.status).toBe(202);
      expect(await first.json()).toEqual({ runId: controller.status.runId });
      expect(second.status).toBe(409);
      expect(await second.json()).toEqual({ error: { key: 'api.runInProgress' } });
      await controller.whenIdle();
      expect(controller.status.lastRun).toMatchObject({
        outcome: 'completed',
        title: { key: 'runs.addAccount' },
      });
    });
  });

  describe('map', () => {
    const T0 = Date.UTC(2026, 10, 27, 0, 17) / 1000;

    /** An account playing pl236, with a little of pl236's map already mirrored. */
    async function withMap() {
      const context = setup();
      const { profile } = context.accounts.newProfile();
      await context.accounts.save({
        username: 'Gracz_1',
        worlds: [{ id: 'pl236', name: 'Świat 236' }],
        profile,
      });
      const store = context.mirror.store('pl236');
      store.applyVillages(
        [
          { id: 377, name: 'Warschau', x: 484, y: 542, playerId: 7, points: 328 },
          { id: 4168, name: 'Wioska barbarzyńska', x: 483, y: 542, playerId: 0, points: 33 },
        ],
        T0,
        T0,
      );
      store.applyPlayers(
        [{ id: 7, name: 'Gracz_1', allyId: 0, villages: 1, points: 328, rank: 1 }],
        T0,
        T0,
      );
      return context;
    }

    it('lists no worlds before an account is added', async () => {
      const response = await setup().app.request('/api/map');

      expect(await response.json()).toEqual({ worlds: [] });
    });

    it('reports the mirror of every world the accounts play', async () => {
      const { app } = await withMap();

      const response = await app.request('/api/map');

      expect(await response.json()).toMatchObject({
        worlds: [{ world: 'pl236', villages: 2, barbarianVillages: 1, players: 1 }],
      });
    });

    it('serves every village of the world compactly, with owners and tribes', async () => {
      const { app } = await withMap();

      const response = await app.request('/api/map/pl236/villages');

      expect(await response.json()).toEqual({
        villages: [
          [377, 'Warschau', 484, 542, 7, 328],
          [4168, 'Wioska barbarzyńska', 483, 542, 0, 33],
        ],
        players: [[7, 'Gracz_1', 0]],
        allies: [],
      });
    });

    it('refuses worlds no account plays', async () => {
      const { app } = await withMap();

      expect((await app.request('/api/map/pl999/villages')).status).toBe(404);
      expect((await app.request('/api/map/pl999/accounts')).status).toBe(404);
    });

    it('finds the accounts playing the world, with their villages', async () => {
      const { app } = await withMap();

      const response = await app.request('/api/map/pl236/accounts');

      expect(await response.json()).toEqual({
        accounts: [
          {
            username: 'Gracz_1',
            player: { id: 7, name: 'Gracz_1', allyId: 0, villages: 1, points: 328 },
            villages: [{ id: 377, name: 'Warschau', x: 484, y: 542, playerId: 7, points: 328 }],
          },
        ],
      });
    });

    it('serves a village with its history', async () => {
      const { app } = await withMap();

      const response = await app.request('/api/map/pl236/villages/377');

      expect(await response.json()).toEqual({
        village: { id: 377, name: 'Warschau', x: 484, y: 542, playerId: 7, points: 328 },
        history: [{ at: new Date(T0 * 1000).toISOString(), playerId: 7, points: 328 }],
        players: [{ id: 7, name: 'Gracz_1', allyId: 0, villages: 1, points: 328 }],
      });
      expect((await app.request('/api/map/pl236/villages/1')).status).toBe(404);
    });
  });

  describe('game', () => {
    const READ_AT = new Date('2026-11-27T14:00:00.000Z');
    const WARSCHAU = { id: 377, name: 'Warschau', x: 484, y: 542 };
    const BARBARIAN = { id: 4762, name: 'Wioska barbarzyńska', x: 480, y: 541 };

    async function withAccount(context = setup()) {
      const { profile } = context.accounts.newProfile();
      await context.accounts.save({
        username: 'Gracz_1',
        worlds: [{ id: 'pl236', name: 'Świat 236' }],
        profile,
      });
      return context;
    }

    function report(id: number, at: string, target = BARBARIAN) {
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

    it('serves nothing read yet for a world an account plays', async () => {
      const { app } = await withAccount();

      const response = await app.request('/api/game/pl236');

      expect(await response.json()).toEqual({
        world: 'pl236',
        config: null,
        accounts: [{ username: 'Gracz_1', readAt: null, villages: [], commands: [], limits: {} }],
      });
      expect((await app.request('/api/game/pl999')).status).toBe(404);
    });

    it('serves what was read: the villages, their troop movements and the world settings', async () => {
      const { app, games } = await withAccount();
      const store = games.store('pl236');
      const config = {
        speed: 1,
        unitSpeed: 1,
        church: true,
        relics: false,
        attackRatio: null,
        fakeLimit: 0,
        units: [{ id: 'spear', speed: 18, carry: 25, attack: 10, pop: 1 }],
      };
      store.saveWorldConfig(config, READ_AT);
      store.saveRead('gracz_1', 7, READ_AT);
      const village = {
        village: WARSCHAU,
        home: { spear: 28 },
        faith: true,
        population: null,
        points: null,
        readAt: READ_AT.toISOString(),
      };
      store.saveVillage(7, village);
      const command = {
        id: 1047522325,
        type: 'attack',
        villageId: 377,
        target: BARBARIAN,
        targetPlayerId: 0,
        departedAt: '2026-11-27T13:56:25.000Z',
        arrivesAt: '2026-11-27T15:27:07.472Z',
        returnsAt: '2026-11-27T16:57:49.000Z',
        units: { spear: 10 },
      };
      store.saveCommands(377, [command]);
      store.setUnitLimits(377, { light: 10 });

      const response = await app.request('/api/game/pl236');

      expect(await response.json()).toEqual({
        world: 'pl236',
        config,
        accounts: [
          {
            username: 'Gracz_1',
            readAt: READ_AT.toISOString(),
            villages: [village],
            commands: [command],
            limits: { 377: { light: 10 } },
          },
        ],
      });
    });

    it('starts reading the game on the account, and refuses another run meanwhile', async () => {
      const { app, controller, reads } = await withAccount(setup({ job: () => sleep(20) }));

      const first = await app.request(
        '/api/game/pl236/read',
        sendJson('POST', { username: 'gracz_1' }),
      );
      const second = await app.request(
        '/api/game/pl236/read',
        sendJson('POST', { username: 'Gracz_1' }),
      );

      expect(first.status).toBe(202);
      expect(await first.json()).toEqual({ runId: controller.status.runId });
      expect(second.status).toBe(409);
      expect(reads[0]).toEqual({ username: 'Gracz_1', world: 'pl236', worldName: 'Świat 236' });
      await controller.whenIdle();
      expect(controller.status.lastRun).toMatchObject({
        outcome: 'completed',
        title: { key: 'runs.readGame', params: { world: 'Świat 236' } },
      });
    });

    it('refuses to read a world the account doesn’t play, or an unknown account', async () => {
      const { app, reads } = await withAccount();

      const read = (world: string, body: unknown) =>
        app.request(`/api/game/${world}/read`, sendJson('POST', body));

      expect((await read('pl999', { username: 'Gracz_1' })).status).toBe(404);
      expect((await read('pl236', { username: 'Nikt' })).status).toBe(404);
      expect((await read('pl236', { username: '' })).status).toBe(400);
      expect(reads).toEqual([]);
    });

    it('serves the reports on a village, newest first', async () => {
      const { app, games } = await withAccount();
      const store = games.store('pl236');
      store.saveVillage(7, {
        village: WARSCHAU,
        home: {},
        faith: true,
        population: null,
        points: null,
        readAt: READ_AT.toISOString(),
      });
      store.saveReport(report(285695, '2026-11-27T13:40:27.306Z'), READ_AT);
      store.saveReport(report(245483, '2026-11-27T08:48:07.542Z'), READ_AT);
      store.saveReport(
        report(244098, '2026-11-27T08:37:08.527Z', { ...BARBARIAN, id: 856 }),
        READ_AT,
      );

      const response = await app.request('/api/game/pl236/villages/4762/reports');

      // Without the world's settings there is nothing to estimate with yet.
      expect(await response.json()).toEqual({
        reports: [
          report(285695, '2026-11-27T13:40:27.306Z'),
          report(245483, '2026-11-27T08:48:07.542Z'),
        ],
        predictions: {},
        estimate: null,
      });
      expect((await app.request('/api/game/pl999/villages/4762/reports')).status).toBe(404);
    });
  });

  describe('farming', () => {
    const NOW = new Date('2026-11-27T15:00:00.000Z');
    const T0 = Date.UTC(2026, 10, 27, 0, 17) / 1000;
    const WARSCHAU = { id: 377, name: 'Warschau', x: 484, y: 542 };
    const CONFIG = {
      speed: 1,
      unitSpeed: 1,
      church: true,
      relics: false,
      attackRatio: null,
      fakeLimit: 0,
      units: [
        { id: 'spear', speed: 18, carry: 25, attack: 10, pop: 1 },
        { id: 'sword', speed: 22, carry: 15, attack: 25, pop: 1 },
        { id: 'spy', speed: 9, carry: 0, attack: 0, pop: 2 },
        { id: 'light', speed: 10, carry: 80, attack: 130, pop: 4 },
        { id: 'knight', speed: 10, carry: 100, attack: 150, pop: 10 },
      ],
    };

    /** An account whose game has been read, on a map with barbarian and player villages. */
    async function farming() {
      const context = setup({ now: () => NOW });
      const { profile } = context.accounts.newProfile();
      await context.accounts.save({
        username: 'Gracz_1',
        worlds: [{ id: 'pl236', name: 'Świat 236' }],
        profile,
      });
      const map = context.mirror.store('pl236');
      map.applyVillages(
        [
          { ...WARSCHAU, playerId: 7, points: 328 },
          { id: 4762, name: 'Wioska barbarzyńska', x: 480, y: 541, playerId: 0, points: 36 },
          { id: 4168, name: 'Wioska barbarzyńska', x: 483, y: 542, playerId: 0, points: 33 },
          { id: 900, name: 'Gród', x: 486, y: 542, playerId: 8, points: 900 },
        ],
        T0,
        T0,
      );
      map.applyPlayers(
        [
          { id: 7, name: 'Gracz_1', allyId: 0, villages: 1, points: 328, rank: 1 },
          { id: 8, name: 'Gracz_2', allyId: 0, villages: 1, points: 900, rank: 2 },
        ],
        T0,
        T0,
      );
      const store = context.games.store('pl236');
      store.saveWorldConfig(CONFIG, NOW);
      store.saveRead('Gracz_1', 7, NOW);
      store.saveVillage(7, {
        village: WARSCHAU,
        home: { spear: 20, sword: 10, spy: 2, light: 10, knight: 1 },
        faith: true,
        population: null,
        points: null,
        readAt: NOW.toISOString(),
      });
      // 4762 was emptied two hours ago, so it has two hours of production now.
      store.saveReport(
        {
          id: 1,
          at: '2026-11-27T13:00:00.000Z',
          from: WARSCHAU,
          target: { id: 4762, name: 'Wioska barbarzyńska', x: 480, y: 541 },
          targetPlayerId: 0,
          sent: { light: 5, spy: 1 },
          lost: {},
          defender: { units: {}, lost: {} },
          loot: { resources: { wood: 50, stone: 20, iron: 10 }, carried: 80, capacity: 400 },
          spy: {
            resources: { wood: 0, stone: 0, iron: 0 },
            buildings: { wood: 2, stone: 1, storage: 3, hide: 1 },
            unitsAway: {},
          },
        },
        NOW,
      );
      return context;
    }

    it('scouts the villages never seen, and raids the ones a scout has seen as they are', async () => {
      const { app } = await farming();

      const plan = GamePlanSchema.parse(await (await app.request('/api/game/pl236/plan')).json());

      expect(plan.whitelist).toEqual([]);
      const [account] = plan.accounts;
      expect(account?.username).toBe('Gracz_1');
      // No report mentions 4168: a scout goes first, and no raid until it has reported. A
      // scout saw 4762 as it is now, so the raid goes, with no scout along.
      const attacks = account?.plan?.attacks ?? [];
      expect(
        attacks.map((attack) => [attack.kind ?? 'raid', attack.village.id, attack.expected]),
      ).toEqual([
        ['scout', 4168, 0],
        ['raid', 4762, 272],
      ]);
      expect(attacks[0]?.units).toEqual({ spy: 1 });
      expect(attacks[1]?.units.spy).toBeUndefined();
      // Players' villages are only farmed when the user whitelists their player.
      expect(attacks.some((attack) => attack.village.id === 900)).toBe(false);
    });

    it('serves a village’s estimate, and what each report was predicted to find', async () => {
      const { app } = await farming();

      const response = await app.request('/api/game/pl236/villages/4762/reports');

      const body = VillageReportsSchema.parse(await response.json());
      expect(body.estimate).toMatchObject({
        firstVisit: false,
        // Tartak 2, cegielnia 1, no huta: 35 + 30 + 5 an hour, for two hours.
        estimate: 140,
        perHour: 70,
        buildingsKnown: true,
        excluded: null,
      });
      // Two-hour-old news is trusted 79%; the rest is what a first visit typically brings
      // (325 until three are measured).
      const trusted = 0.5 ** (2 / 6);
      expect(body.estimate?.expected).toBe(Math.round(140 * trusted + 325 * (1 - trusted)));
      const players = await app.request('/api/game/pl236/villages/900/reports');
      expect(VillageReportsSchema.parse(await players.json()).estimate).toBeNull();
    });

    it('adds players to the whitelist by name, and removes them', async () => {
      const { app } = await farming();

      const added = await app.request(
        '/api/game/pl236/whitelist',
        sendJson('POST', { name: 'gracz_2' }),
      );

      expect(await added.json()).toEqual({ whitelist: [{ id: 8, name: 'Gracz_2', points: 900 }] });
      // Its village has never been seen: a scout goes first.
      const plan = GamePlanSchema.parse(await (await app.request('/api/game/pl236/plan')).json());
      expect(plan.accounts[0]?.plan?.attacks).toContainEqual(
        expect.objectContaining({
          kind: 'scout',
          village: expect.objectContaining({ id: 900 }) as unknown,
          firstVisit: true,
          units: { spy: 1 },
        }),
      );
      const removed = await app.request('/api/game/pl236/whitelist/8', { method: 'DELETE' });
      expect(await removed.json()).toEqual({ whitelist: [] });
    });

    it('removes a player by the game’s id, as long as the game’s ids run', async () => {
      const { app, games } = await farming();
      // Seven digits, as players' ids on pl236 have.
      games.store('pl236').addToWhitelist(1_234_567, NOW);

      const removed = await app.request('/api/game/pl236/whitelist/1234567', { method: 'DELETE' });

      expect(removed.status).toBe(200);
      expect(await removed.json()).toEqual({ whitelist: [] });
      expect(games.store('pl236').whitelist()).toEqual([]);
    });

    it('leaves out a player with less than a tenth of the account’s points while the rule holds', async () => {
      const { app, games, mirror } = await farming();
      games
        .store('pl236')
        .saveWorldConfig(
          { ...CONFIG, attackRatio: { ratio: 10, until: '2027-01-24T11:00:00.000Z' } },
          NOW,
        );
      // Gracz_1 has 328 points: 33 is just below a tenth of them.
      mirror.store('pl236').applyPlayers(
        [
          { id: 7, name: 'Gracz_1', allyId: 0, villages: 1, points: 328, rank: 1 },
          { id: 8, name: 'Gracz_2', allyId: 0, villages: 1, points: 32, rank: 2 },
        ],
        T0 + 3600,
        T0 + 3600,
      );
      await app.request('/api/game/pl236/whitelist', sendJson('POST', { name: 'Gracz_2' }));

      const plan = GamePlanSchema.parse(await (await app.request('/api/game/pl236/plan')).json());

      expect(plan.whitelist).toEqual([{ id: 8, name: 'Gracz_2', points: 32 }]);
      const farm = plan.accounts[0]?.plan;
      expect(farm?.outOfRange).toEqual([
        { playerId: 8, points: 32, ratio: 10, until: '2027-01-24T11:00:00.000Z' },
      ]);
      expect(farm?.attacks.some((attack) => attack.village.id === 900)).toBe(false);
    });

    it('refuses to whitelist a player the map doesn’t know', async () => {
      const { app } = await farming();

      const response = await app.request(
        '/api/game/pl236/whitelist',
        sendJson('POST', { name: 'Nikt' }),
      );

      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({
        error: { key: 'api.playerNotFound', params: { name: 'Nikt' } },
      });
    });

    it('keeps a village’s farming limits, and plans within them', async () => {
      const { app } = await farming();

      const saved = await app.request(
        '/api/game/pl236/villages/377/limits',
        sendJson('PUT', { limits: { light: 0, spy: 0 } }),
      );

      expect(await saved.json()).toEqual({ limits: { light: 0, spy: 0 } });
      const plan = GamePlanSchema.parse(await (await app.request('/api/game/pl236/plan')).json());
      const attacks = plan.accounts[0]?.plan?.attacks ?? [];
      expect(attacks.length).toBeGreaterThan(0);
      expect(attacks.every((attack) => !attack.units.light && !attack.units.spy)).toBe(true);
      // Only the accounts' own villages, and only whole numbers of units.
      const elsewhere = sendJson('PUT', { limits: { light: 1 } });
      expect((await app.request('/api/game/pl236/villages/999/limits', elsewhere)).status).toBe(
        404,
      );
      const negative = sendJson('PUT', { limits: { light: -1 } });
      expect((await app.request('/api/game/pl236/villages/377/limits', negative)).status).toBe(400);
    });

    it('turns an account’s farming loop on and off, with its latest attacks', async () => {
      const { app, games } = await farming();
      const before = FarmingSchema.parse(
        await (await app.request('/api/game/pl236/farming')).json(),
      );
      expect(before.accounts).toEqual([
        {
          username: 'Gracz_1',
          status: {
            mode: 'off',
            state: 'off',
            nextAt: null,
            nextReason: null,
            error: null,
            lastCycle: null,
          },
          recent: [],
        },
      ]);

      const turnedOn = await app.request(
        '/api/game/pl236/farming',
        sendJson('PUT', { username: 'gracz_1', mode: 'dry' }),
      );

      const after = FarmingSchema.parse(await turnedOn.json());
      expect(after.accounts[0]?.status).toMatchObject({
        mode: 'dry',
        state: 'waiting',
        nextReason: { key: 'farm.nextReason.start' },
      });
      games.store('pl236').saveAttempt({
        runId: '20261127-150000-abcd',
        username: 'Gracz_1',
        outcome: 'dry',
        reason: null,
        at: NOW.toISOString(),
        villageId: 377,
        attack: {
          group: 'fast',
          village: { id: 4168, name: 'Wioska barbarzyńska', x: 483, y: 542 },
          playerId: 0,
          distance: 1,
          firstVisit: true,
          wall: 1,
          buildingsKnown: false,
          expected: 46,
          units: { light: 5, spy: 1 },
          capacity: 400,
          arrivesAt: '2026-11-27T15:10:00.000Z',
          returnsAt: '2026-11-27T15:20:00.000Z',
          score: 34.5,
        },
        confirmation: { playerId: 0, durationSeconds: 600, morale: 100, strength: 100 },
        commandId: null,
        arrivesAt: '2026-11-27T15:10:00.000Z',
        returnsAt: '2026-11-27T15:20:00.000Z',
        report: null,
      });
      const listed = FarmingSchema.parse(
        await (await app.request('/api/game/pl236/farming')).json(),
      );
      expect(listed.accounts[0]?.recent.map((attempt) => attempt.outcome)).toEqual(['dry']);

      const off = await app.request(
        '/api/game/pl236/farming',
        sendJson('PUT', { username: 'Gracz_1', mode: 'off' }),
      );
      expect(FarmingSchema.parse(await off.json()).accounts[0]?.status.state).toBe('off');
      const nobody = sendJson('PUT', { username: 'Nikt', mode: 'live' });
      expect((await app.request('/api/game/pl236/farming', nobody)).status).toBe(404);
      const unknown = sendJson('PUT', { username: 'Gracz_1', mode: 'fast' });
      expect((await app.request('/api/game/pl236/farming', unknown)).status).toBe(400);
      const nothing = sendJson('PUT', { username: 'Gracz_1' });
      expect((await app.request('/api/game/pl236/farming', nothing)).status).toBe(400);
    });

    it('remembers the account and world the UI shows, for the next launch', async () => {
      const { app } = await farming();
      const saved = async () =>
        SelectionResponseSchema.parse(await (await app.request('/api/selection')).json());
      const choose = (selection: object) =>
        app.request('/api/selection', sendJson('PUT', selection));
      expect(await saved()).toEqual({ selection: null });

      const chosen = await choose({ username: 'gracz_1', world: 'pl236' });

      const selection = { username: 'Gracz_1', world: 'pl236' };
      expect(await chosen.json()).toEqual({ selection });
      expect(await saved()).toEqual({ selection });
      // Only an account, in a world it plays.
      expect((await choose({ username: 'Gracz_1', world: 'pl999' })).status).toBe(404);
      expect((await choose({ username: 'Nikt', world: 'pl236' })).status).toBe(404);
      expect((await choose({ username: 'Gracz_1', world: '../pl236' })).status).toBe(400);
      expect(await saved()).toEqual({ selection });
    });

    it('serves how each account’s farming went, day by day', async () => {
      const { app, games } = await farming();
      const store = games.store('pl236');
      const target = { id: 4168, name: 'Wioska barbarzyńska', x: 483, y: 542 };
      // Druid's attack, out from 14:00 to 14:20, and its report.
      store.saveReport(
        {
          id: 2,
          at: '2026-11-27T14:10:00.000Z',
          from: WARSCHAU,
          target,
          targetPlayerId: 0,
          sent: { light: 5, spy: 1 },
          lost: {},
          defender: { units: {}, lost: {} },
          loot: { resources: { wood: 100, stone: 100, iron: 100 }, carried: 300, capacity: 400 },
          spy: null,
        },
        NOW,
      );
      store.saveAttempt({
        runId: '20261127-140000-abcd',
        username: 'Gracz_1',
        outcome: 'sent',
        reason: null,
        at: '2026-11-27T14:00:00.000Z',
        villageId: 377,
        attack: {
          group: 'fast',
          village: target,
          playerId: 0,
          distance: 1,
          firstVisit: false,
          wall: 0,
          buildingsKnown: true,
          expected: 280,
          units: { light: 5, spy: 1 },
          capacity: 400,
          arrivesAt: '2026-11-27T14:10:00.000Z',
          returnsAt: '2026-11-27T14:20:00.000Z',
          score: 600,
        },
        confirmation: { playerId: 0, durationSeconds: 600, morale: 100, strength: 100 },
        commandId: 9001,
        arrivesAt: '2026-11-27T14:10:00.000Z',
        returnsAt: '2026-11-27T14:20:00.000Z',
        report: { id: 2, at: '2026-11-27T14:10:00.000Z', carried: 300, capacity: 400, lost: {} },
      });
      // The loop has been sending since 14:00.
      const allotted = { spear: 20, spy: 2, light: 10 };
      store.saveFarmSample('Gracz_1', {
        at: Date.parse('2026-11-27T14:00:00.000Z'),
        allotted,
        out: { light: 5, spy: 1 },
      });
      store.saveFarmSample('Gracz_1', {
        at: Date.parse('2026-11-27T14:30:00.000Z'),
        allotted,
        out: {},
      });
      // Read at noon, the village had 300 people: 15 for a chance at a relic, which both
      // attacks (22) had. Druid's found one.
      store.saveVillage(7, {
        village: WARSCHAU,
        home: {},
        faith: true,
        population: 300,
        points: null,
        readAt: '2026-11-27T12:00:00.000Z',
      });
      store.saveRelicFinds('Gracz_1', [
        { id: 5, name: 'Tandetny topór', acquiredAt: '2026-11-27T14:10:00.000Z' },
      ]);

      const response = await app.request('/api/game/pl236/stats');

      expect(FarmStatsSchema.parse(await response.json())).toEqual({
        world: 'pl236',
        accounts: [
          {
            username: 'Gracz_1',
            days: [
              {
                date: '2026-11-27',
                // The report of 13:00 is of an attack the player sent.
                loot: { druid: 300, manual: 80 },
                attacks: 1,
                carried: 300,
                capacity: 400,
                // From 14:00 until now, 15:00: 1300 carry in all, 400 of it out for 20 minutes.
                runningHours: 1,
                allottedHours: 1300,
                farmingHours: 133.33,
              },
            ],
            relics: [{ name: 'Tandetny topór', at: '2026-11-27T14:10:00.000Z', tries: 2 }],
          },
        ],
      });
      expect((await app.request('/api/game/pl999/stats')).status).toBe(404);
    });
  });

  describe('runs', () => {
    it('treats stop without a run as a no-op', async () => {
      const response = await setup().app.request('/api/run/stop', { method: 'POST' });

      expect(await response.json()).toMatchObject({ state: 'idle' });
    });

    it('keeps a farming cycle’s decision log in its run folder, not in the UI', async () => {
      const { app, paths } = setup();
      const runId = '20261127-150000-abcd';
      const { dir } = runPaths(paths, runId);
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, 'farm.json'), '{"version":1}');

      expect((await app.request(`/api/runs/${runId}/farm.json`)).status).toBe(404);
    });

    it('serves screenshots of a run and nothing else', async () => {
      const { app, paths } = setup();
      const runId = '20261126-100000-abcd';
      const { screenshotsDir } = runPaths(paths, runId);
      await mkdir(screenshotsDir, { recursive: true });
      await writeFile(path.join(screenshotsDir, 'final.png'), 'png-bytes');

      const found = await app.request(`/api/runs/${runId}/screenshots/final.png`);
      expect(found.status).toBe(200);
      expect(found.headers.get('content-type')).toBe('image/png');
      expect(await found.text()).toBe('png-bytes');

      for (const url of [
        `/api/runs/${runId}/screenshots/other.png`,
        `/api/runs/${runId}/screenshots/..%2F..%2Fevents.jsonl`,
        `/api/runs/not-a-run/screenshots/final.png`,
      ]) {
        expect((await app.request(url)).status, url).toBe(404);
      }
    });
  });

  it('serves the game’s icons Druid saved, and nothing else', async () => {
    const { app, paths } = setup();
    await mkdir(paths.iconsDir, { recursive: true });
    await writeFile(path.join(paths.iconsDir, 'spear.webp'), 'webp-bytes');
    await writeFile(path.join(paths.iconsDir, 'header.webp'), 'sprite-bytes');

    const found = await app.request('/api/icons/spear');
    expect(found.status).toBe(200);
    expect(found.headers.get('content-type')).toBe('image/webp');
    expect(await found.text()).toBe('webp-bytes');
    expect(await (await app.request('/api/icons/header')).text()).toBe('sprite-bytes');

    for (const url of ['/api/icons/sword', '/api/icons/..%2Fgame', '/api/icons/units/spear']) {
      expect((await app.request(url)).status, url).toBe(404);
    }
  });

  it('streams the current status as soon as a client connects', async () => {
    const response = await setup().app.request('/api/events');
    const reader = response.body!.getReader();

    // Node types the body as a stream of `any`.
    const chunk: unknown = (await reader.read()).value;
    await reader.cancel();

    expect(response.headers.get('content-type')).toContain('text/event-stream');
    expect(new TextDecoder().decode(chunk as Uint8Array)).toContain('event: status');
  });

  it('answers unknown API paths with JSON', async () => {
    const response = await setup().app.request('/api/nope');

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: { key: 'api.notFound' } });
  });

  it('hides the details of unexpected server errors', async () => {
    const { app, accounts } = setup();
    accounts.list = () => Promise.reject(new Error('disk on fire'));
    const logged: unknown[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => void logged.push(args);
    try {
      const response = await app.request('/api/accounts');

      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: { key: 'api.serverError' } });
      expect(logged).toHaveLength(1);
    } finally {
      console.error = original;
    }
  });

  it('serves the built UI, falling back to the app shell for client-side routes', async () => {
    const uiDir = path.join(tempDir(), 'ui');
    await mkdir(path.join(uiDir, 'assets'), { recursive: true });
    await writeFile(path.join(uiDir, 'index.html'), '<div id="root"></div>');
    await writeFile(path.join(uiDir, 'assets', 'app.js'), 'console.log(1)');
    const { app } = setup({ uiDir });

    expect(await (await app.request('/')).text()).toBe('<div id="root"></div>');
    expect(await (await app.request('/assets/app.js')).text()).toBe('console.log(1)');
    expect(await (await app.request('/accounts/jan')).text()).toBe('<div id="root"></div>');
  });

  it('refuses requests addressed to another host', async () => {
    const response = await setup().app.request('http://attacker.example/api/health');

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: { key: 'api.forbidden' } });
  });
});
