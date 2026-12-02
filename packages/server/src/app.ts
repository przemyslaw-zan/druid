import type { Hono } from 'hono';
import { createApi } from './api/routes';
import { addAccountTask } from './automation/add-account';
import type { LaunchFn } from './automation/browser';
import { BrowserWindows } from './automation/browser-windows';
import { RunController } from './automation/controller';
import { flashBrowserWindow } from './automation/attention';
import { farmCycleTask } from './automation/farm-cycle';
import { FarmLoop, type FARM_DELAYS } from './automation/farm-loop';
import { readGameTask } from './automation/read-game';
import { GameStores } from './game/game-store';
import { closeServer, listen } from './http/server';
import { MapMirror } from './map/map-mirror';
import { AccountStore } from './storage/account-store';
import { dataPaths } from './storage/paths';
import { GameIcons } from './storage/game-icons';
import { RunStore } from './storage/run-store';
import { SelectionStore } from './storage/selection-store';
import { SettingsStore } from './storage/settings-store';
import { APP_VERSION } from './version';

export interface AppOptions {
  /** Where settings, accounts, their browser profiles, maps and run logs are kept. */
  dataDir: string;
  /** Built UI to serve. Omitted in development, where Vite serves the UI. */
  uiDir?: string;
  host?: string;
  /** 0 picks a free port. */
  port?: number;
  version?: string;
  /**
   * Where the UI is, for the links to it (the resting page's): Vite's in development, the
   * app's own address if not given.
   */
  uiUrl?: string;
  /** The app always automates plemiona.pl; tests point it at a fake copy of its pages. */
  siteUrl?: string;
  /** Where a world's server is, e.g. https://pl236.plemiona.pl. Tests use the fake site. */
  worldUrl?: (world: string) => string;
  /** How browsers start. Tests keep the login window hidden and log in themselves. */
  launch?: LaunchFn;
  /** The map mirror. Tests swap its downloads, or turn off its schedule. */
  map?: {
    fetch?: typeof fetch;
    /** Only check when asked (`mirror.checkAll()`), instead of every 10 minutes. */
    manual?: boolean;
  };
  /**
   * Reading the game. Tests leave out the pause between pages, and see who is called to the
   * browser window instead of its taskbar button flashing.
   */
  game?: {
    pauseMs?: number;
    botCheckWaitMs?: number;
    attention?: (profileDir: string) => void;
  };
  /**
   * The farming loops, which start off. Development picks up the ones that were on after a
   * restart for a change to the code (`resume`, see dev.ts). Tests shorten their delays, or
   * leave them for the test to start.
   */
  farm?: { delays?: Partial<typeof FARM_DELAYS>; manual?: boolean; resume?: boolean };
}

export interface RunningApp {
  readonly url: string;
  readonly port: number;
  readonly controller: RunController;
  readonly accounts: AccountStore;
  readonly mirror: MapMirror;
  readonly games: GameStores;
  readonly farm: FarmLoop;
  readonly app: Hono;
  /**
   * Stops any run, the farming loops, the accounts' browser windows, the map mirror and the
   * server. Safe to call more than once.
   */
  close(): Promise<void>;
}

export async function startApp(options: AppOptions): Promise<RunningApp> {
  const paths = dataPaths(options.dataDir);
  const settings = new SettingsStore(paths.settingsFile);
  const accounts = new AccountStore(paths.accountsFile, paths.profilesDir);
  const runStore = new RunStore(paths, (error) =>
    console.error('Could not write run data:', error),
  );
  const controller = new RunController({ settingsStore: settings, runStore });
  const mirror = new MapMirror({
    dir: paths.worldsDir,
    // The worlds the saved accounts play. A broken accounts file shows up elsewhere.
    worlds: async () =>
      (await accounts.list().catch(() => [])).flatMap((account) =>
        account.worlds.map((world) => world.id),
      ),
    worldUrl: options.worldUrl,
    fetch: options.map?.fetch,
  });
  const games = new GameStores(paths.gameDir);
  const windows = new BrowserWindows(options.launch);
  const icons = new GameIcons(paths.iconsDir);
  // Known once the server listens.
  let appUrl: string | undefined = undefined;
  const reading = {
    accounts,
    games,
    mirror,
    windows,
    icons,
    siteUrl: options.siteUrl,
    worldUrl: options.worldUrl,
    pauseMs: options.game?.pauseMs,
    botCheckWaitMs: options.game?.botCheckWaitMs,
    attention:
      options.game?.attention ?? ((profileDir: string) => void flashBrowserWindow(profileDir)),
    appUrl: () => appUrl,
    nextCycleAt: (world: string, username: string) => {
      const status = farm.status(world, username);
      return status.state === 'waiting' && status.nextAt ? new Date(status.nextAt) : null;
    },
  };
  const farm = new FarmLoop({
    controller,
    games,
    accounts,
    cycle: (target, hooks) => farmCycleTask(reading, target, hooks),
    delays: options.farm?.delays,
  });
  const app = createApi({
    controller,
    settings,
    accounts,
    mirror,
    games,
    farm,
    selection: new SelectionStore(paths.selectionFile),
    icons,
    addAccount: () =>
      addAccountTask({ accounts, windows, siteUrl: options.siteUrl, launch: options.launch }),
    readGame: (target) => readGameTask(reading, target),
    paths,
    uiDir: options.uiDir,
    version: options.version ?? APP_VERSION,
  });

  const host = options.host ?? '127.0.0.1';
  const { server, port } = await listen(app, host, options.port ?? 4000);
  appUrl = options.uiUrl ?? `http://${host}:${port}/`;
  if (!options.map?.manual) mirror.start();
  if (!options.farm?.manual) await farm.start({ resume: options.farm?.resume });

  let closing: Promise<void> | undefined;
  return {
    url: `http://${host}:${port}`,
    port,
    controller,
    accounts,
    mirror,
    games,
    farm,
    app,
    close: () =>
      (closing ??= (async () => {
        farm.close();
        await controller.stop();
        await windows.closeAll();
        await closeServer(server);
        await mirror.stop();
        games.close();
        await runStore.flush();
      })()),
  };
}
