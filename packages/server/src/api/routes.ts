import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import {
  accountKey,
  apiError,
  FarmingRequestSchema,
  message,
  ReadGameRequestSchema,
  SelectionSchema,
  SettingsSchema,
  toApiIssues,
  UnitLimitsRequestSchema,
  WhitelistRequestSchema,
  type AccountList,
  type Farming,
  type FarmStats,
  type GamePlan,
  type GameWorld,
  type Health,
  type MapAccounts,
  type MapOverview,
  type SelectionResponse,
  type StartRunResponse,
  type UnitLimitsRequest,
  type VillageReports,
  type Whitelist,
  type WorldMap,
} from '@druid/shared';
import { Hono, type Context } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { z } from 'zod';
import type { RunController, RunTask } from '../automation/controller';
import type { FarmLoop } from '../automation/farm-loop';
import type { GameToRead } from '../automation/read-game';
import { UserFacingError } from '../errors';
import { accountFarmDays, statsSince } from '../game/farm-stats';
import { accountPlan, villageForecast, whitelistOf } from '../game/farming';
import type { GameStores } from '../game/game-store';
import { relicFindsOf } from '../game/relics';
import type { MapMirror } from '../map/map-mirror';
import type { AccountStore } from '../storage/account-store';
import { isNodeError } from '../storage/fs-utils';
import { RUN_ID_PATTERN, runPaths, type DataPaths } from '../storage/paths';
import type { SelectionStore } from '../storage/selection-store';
import type { SettingsStore } from '../storage/settings-store';
import type { GameIcons } from '../storage/game-icons';
import { pumpRunEvents } from './events-stream';
import { localOnly } from './security';

const SCREENSHOT_FILE = /^[a-z0-9-]+\.png$/;
/** How many of an account's latest farming attacks the UI lists. */
const RECENT_ATTEMPTS = 30;

export interface ApiDeps {
  controller: RunController;
  settings: SettingsStore;
  accounts: AccountStore;
  mirror: MapMirror;
  games: GameStores;
  /** The game's icons, as Druid saved them. */
  icons: Pick<GameIcons, 'read'>;
  /** The farming loops. */
  farm: Pick<FarmLoop, 'status' | 'setMode'>;
  /** The account and world the UI showed last. */
  selection: SelectionStore;
  /** Builds the run in which the player logs in to a new account and Druid saves it. */
  addAccount: () => RunTask;
  /** Builds the run that reads the game in a world on an account. */
  readGame: (target: GameToRead) => RunTask;
  paths: DataPaths;
  /** Built UI to serve. Omitted in development, where Vite serves the UI. */
  uiDir?: string;
  version: string;
  /** The clock the estimates run on. Tests set it. */
  now?: () => Date;
}

/** An id from the path. Players' ids in the game have 7 to 9 digits. */
function integer(text: string | undefined): number | undefined {
  return text !== undefined && /^\d{1,15}$/.test(text) ? Number(text) : undefined;
}

function notFound(c: Context) {
  return c.json(apiError(message('api.notFound')), 404);
}

/** The request's JSON body checked against `schema`, or the error response to send instead. */
async function readBody<T>(
  c: Context,
  schema: z.ZodType<T>,
): Promise<{ data: T; response?: never } | { response: Response }> {
  if (!c.req.header('content-type')?.startsWith('application/json')) {
    return { response: c.json(apiError(message('api.unsupportedMediaType')), 415) };
  }
  const parsed = schema.safeParse(await c.req.json().catch(() => undefined));
  if (!parsed.success) {
    const body = apiError(message('api.invalidRequest'), toApiIssues(parsed.error));
    return { response: c.json(body, 400) };
  }
  return { data: parsed.data };
}

export function createApi(deps: ApiDeps): Hono {
  const now = deps.now ?? (() => new Date());
  const app = new Hono();

  const farmingOf = async (world: string): Promise<Farming> => {
    const store = deps.games.store(world);
    const playing = (await deps.accounts.list()).filter((account) =>
      account.worlds.some((w) => w.id === world),
    );
    return {
      world,
      accounts: playing.map((account) => ({
        username: account.username,
        status: deps.farm.status(world, account.username),
        recent: store.attempts(account.username, RECENT_ATTEMPTS),
      })),
    };
  };
  app.use(localOnly());
  app.onError((error, c) => {
    // A broken settings or accounts file: the message tells the user how to fix it.
    if (error instanceof UserFacingError) return c.json(apiError(error.userMessage), 500);
    console.error(error);
    return c.json(apiError(message('api.serverError')), 500);
  });

  const api = new Hono()
    .get('/health', (c) => c.json({ app: 'druid', version: deps.version } satisfies Health))

    .get('/settings', async (c) => c.json(await deps.settings.load()))

    .put('/settings', async (c) => {
      const body = await readBody(c, SettingsSchema);
      if (body.response) return body.response;
      return c.json(await deps.settings.save(body.data));
    })

    .get('/accounts', async (c) =>
      c.json({ accounts: await deps.accounts.list() } satisfies AccountList),
    )

    // The account and world the UI showed last, to open on them after a restart.
    .get('/selection', async (c) =>
      c.json({ selection: await deps.selection.load() } satisfies SelectionResponse),
    )

    .put('/selection', async (c) => {
      const body = await readBody(c, SelectionSchema);
      if (body.response) return body.response;
      const account = (await deps.accounts.list()).find(
        (saved) => accountKey(saved.username) === accountKey(body.data.username),
      );
      if (!account?.worlds.some((w) => w.id === body.data.world)) return notFound(c);
      const selection = await deps.selection.save({ ...body.data, username: account.username });
      return c.json({ selection } satisfies SelectionResponse);
    })

    // Adding an account is a run: a login window opens, and the account is saved once the
    // player has logged in there.
    .post('/accounts', (c) => {
      const result = deps.controller.start(deps.addAccount());
      return result.started
        ? c.json({ runId: result.runId } satisfies StartRunResponse, 202)
        : c.json(apiError(message('api.runInProgress')), 409);
    })

    .get('/map', async (c) => c.json({ worlds: await deps.mirror.status() } satisfies MapOverview))

    // Every village of a world: the map view loads it once and pans over it.
    .get('/map/:world/villages', async (c) => {
      const world = c.req.param('world');
      if (!(await deps.mirror.has(world))) return notFound(c);
      return c.json(deps.mirror.store(world).worldMap() satisfies WorldMap);
    })

    // The saved accounts that play the world, with their villages on its map.
    .get('/map/:world/accounts', async (c) => {
      const world = c.req.param('world');
      if (!(await deps.mirror.has(world))) return notFound(c);
      const store = deps.mirror.store(world);
      const playing = (await deps.accounts.list()).filter((account) =>
        account.worlds.some((w) => w.id === world),
      );
      return c.json({
        accounts: playing.map((account) => {
          const player = store.playerNamed(account.username) ?? null;
          return {
            username: account.username,
            player,
            villages: player ? store.villagesOf(player.id) : [],
          };
        }),
      } satisfies MapAccounts);
    })

    .get('/map/:world/villages/:id', async (c) => {
      const { world, id } = c.req.param();
      const villageId = integer(id);
      if (!(await deps.mirror.has(world)) || villageId === undefined) return notFound(c);
      const details = deps.mirror.store(world).village(villageId);
      return details ? c.json(details) : notFound(c);
    })

    // What Druid last read in the world's game, for each saved account that plays it.
    .get('/game/:world', async (c) => {
      const world = c.req.param('world');
      if (!(await deps.mirror.has(world))) return notFound(c);
      const store = deps.games.store(world);
      const playing = (await deps.accounts.list()).filter((account) =>
        account.worlds.some((w) => w.id === world),
      );
      return c.json({
        world,
        config: store.worldConfig() ?? null,
        accounts: playing.map((account) => {
          const read = store.lastRead(account.username);
          const villages = read ? store.villagesOf(read.playerId) : [];
          return {
            username: account.username,
            readAt: read?.readAt.toISOString() ?? null,
            villages,
            commands: store.commandsOf(villages.map((own) => own.village.id)),
            limits: Object.fromEntries(
              villages.map((own) => [String(own.village.id), store.unitLimits(own.village.id)]),
            ),
          };
        }),
      } satisfies GameWorld);
    })

    // How many of each unit a village may have out farming; a unit left out: all of them.
    .put('/game/:world/villages/:id/limits', async (c) => {
      const { world, id } = c.req.param();
      const villageId = integer(id);
      if (!(await deps.mirror.has(world)) || villageId === undefined) return notFound(c);
      const store = deps.games.store(world);
      if (!store.ownVillage(villageId)) return notFound(c);
      const body = await readBody(c, UnitLimitsRequestSchema);
      if (body.response) return body.response;
      store.setUnitLimits(villageId, body.data.limits);
      return c.json({ limits: store.unitLimits(villageId) } satisfies UnitLimitsRequest);
    })

    // The farming loop of each account that plays the world, and its latest attacks.
    .get('/game/:world/farming', async (c) => {
      const world = c.req.param('world');
      if (!(await deps.mirror.has(world))) return notFound(c);
      return c.json(await farmingOf(world));
    })

    // How well each account's farming loop did, day by day, and the relics it found.
    .get('/game/:world/stats', async (c) => {
      const world = c.req.param('world');
      if (!(await deps.mirror.has(world))) return notFound(c);
      const store = deps.games.store(world);
      const playing = (await deps.accounts.list()).filter((account) =>
        account.worlds.some((w) => w.id === world),
      );
      const at = now();
      return c.json({
        world,
        accounts: playing.map((account) => ({
          username: account.username,
          days: accountFarmDays(store, account.username, at),
          relics: relicFindsOf(store, account.username, statsSince(at)),
        })),
      } satisfies FarmStats);
    })

    // Turns an account's farming loop on (for real, or as a dry run) or off.
    .put('/game/:world/farming', async (c) => {
      const world = c.req.param('world');
      if (!(await deps.mirror.has(world))) return notFound(c);
      const body = await readBody(c, FarmingRequestSchema);
      if (body.response) return body.response;
      const account = (await deps.accounts.list()).find(
        (saved) => accountKey(saved.username) === accountKey(body.data.username),
      );
      if (!account?.worlds.some((w) => w.id === world)) return notFound(c);
      deps.farm.setMode(world, account.username, body.data.mode);
      return c.json(await farmingOf(world));
    })

    // Reading the game is a run: Druid opens the account's pages in its browser.
    .post('/game/:world/read', async (c) => {
      const world = c.req.param('world');
      const body = await readBody(c, ReadGameRequestSchema);
      if (body.response) return body.response;
      const account = (await deps.accounts.list()).find(
        (saved) => accountKey(saved.username) === accountKey(body.data.username),
      );
      const played = account?.worlds.find((w) => w.id === world);
      if (!account || !played) return notFound(c);
      const result = deps.controller.start(
        deps.readGame({ username: account.username, world, worldName: played.name }),
      );
      return result.started
        ? c.json({ runId: result.runId } satisfies StartRunResponse, 202)
        : c.json(apiError(message('api.runInProgress')), 409);
    })

    // The reports on a village of the map, newest first, with what the estimate predicted
    // each would find and what it expects the village holds now.
    .get('/game/:world/villages/:id/reports', async (c) => {
      const { world, id } = c.req.param();
      const villageId = integer(id);
      if (!(await deps.mirror.has(world)) || villageId === undefined) return notFound(c);
      const store = deps.games.store(world);
      const forecast = villageForecast({
        store,
        map: deps.mirror.store(world),
        villageId,
        now: now(),
      });
      return c.json({ reports: store.reportsOn(villageId), ...forecast } satisfies VillageReports);
    })

    // Where each account's units would go now. Nothing is sent from it.
    .get('/game/:world/plan', async (c) => {
      const world = c.req.param('world');
      if (!(await deps.mirror.has(world))) return notFound(c);
      const store = deps.games.store(world);
      const map = deps.mirror.store(world);
      const { farming } = await deps.settings.load();
      const playing = (await deps.accounts.list()).filter((account) =>
        account.worlds.some((w) => w.id === world),
      );
      return c.json({
        world,
        accounts: playing.map((account) => ({
          username: account.username,
          plan: accountPlan({
            store,
            map,
            username: account.username,
            settings: farming,
            now: now(),
          }),
        })),
        whitelist: whitelistOf(store, map),
      } satisfies GamePlan);
    })

    // Players whose villages may be attacked: only the user adds them.
    .post('/game/:world/whitelist', async (c) => {
      const world = c.req.param('world');
      if (!(await deps.mirror.has(world))) return notFound(c);
      const body = await readBody(c, WhitelistRequestSchema);
      if (body.response) return body.response;
      const map = deps.mirror.store(world);
      const player = map.playerNamed(body.data.name);
      if (!player) {
        return c.json(apiError(message('api.playerNotFound', { name: body.data.name })), 404);
      }
      const store = deps.games.store(world);
      store.addToWhitelist(player.id, now());
      return c.json({ whitelist: whitelistOf(store, map) } satisfies Whitelist);
    })

    .delete('/game/:world/whitelist/:playerId', async (c) => {
      const { world, playerId } = c.req.param();
      const id = integer(playerId);
      if (!(await deps.mirror.has(world)) || id === undefined) return notFound(c);
      const store = deps.games.store(world);
      store.removeFromWhitelist(id);
      return c.json({
        whitelist: whitelistOf(store, deps.mirror.store(world)),
      } satisfies Whitelist);
    })

    .get('/status', (c) => c.json(deps.controller.status))

    .post('/run/stop', async (c) => {
      await deps.controller.stop();
      return c.json(deps.controller.status);
    })

    .get('/runs/:runId/screenshots/:file', async (c) => {
      const { runId, file } = c.req.param();
      if (!RUN_ID_PATTERN.test(runId) || !SCREENSHOT_FILE.test(file)) return notFound(c);
      try {
        const image = await readFile(path.join(runPaths(deps.paths, runId).screenshotsDir, file));
        return c.body(new Uint8Array(image), 200, {
          'content-type': 'image/png',
          'cache-control': 'no-store',
        });
      } catch (error) {
        if (isNodeError(error, 'ENOENT')) return notFound(c);
        throw error;
      }
    })

    // The game's own icons, once a read of the game has saved them: a unit's by its id,
    // and `header`, the sprite with the resources.
    .get('/icons/:name', async (c) => {
      const icon = await deps.icons.read(c.req.param('name'));
      if (!icon) return notFound(c);
      return c.body(icon.bytes, 200, {
        'content-type': icon.type,
        'cache-control': 'max-age=86400',
      });
    })

    .get('/events', (c) => streamSSE(c, (stream) => pumpRunEvents(stream, deps.controller)));

  app.route('/api', api);
  app.all('/api/*', notFound);

  if (deps.uiDir) {
    const root = deps.uiDir;
    app.use('*', serveStatic({ root }));
    // Any other path is a client-side route: serve the app shell.
    app.get('*', serveStatic({ root, path: 'index.html' }));
  }

  return app;
}
