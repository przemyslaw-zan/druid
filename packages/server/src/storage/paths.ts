import { homedir } from 'node:os';
import path from 'node:path';

/** Where everything lives inside the data folder. */
export interface DataPaths {
  root: string;
  /** Settings edited in the UI. */
  settingsFile: string;
  /** Saved accounts and their worlds. */
  accountsFile: string;
  /**
   * One browser profile per account, holding its login (cookies that last about 30 days).
   * The browser encrypts them for the Windows user, but treat the folder like a password.
   */
  profilesDir: string;
  /** One SQLite file per world: its map and the history of its villages. */
  worldsDir: string;
  /** One SQLite file per world: what Druid read in the game on the accounts. */
  gameDir: string;
  /** The game's icons, downloaded once (see GameIcons). */
  iconsDir: string;
  /** One folder per run: events.jsonl and screenshots/. */
  runsDir: string;
  /** Written while the packaged app runs, so a second launch can find the first one. */
  instanceFile: string;
  /** The account and world the UI showed last (see SelectionStore). */
  selectionFile: string;
  /**
   * In development: which `pnpm dev` started the server, to tell a restart after a code
   * change from a new launch (see dev.ts).
   */
  devSessionFile: string;
}

export function dataPaths(root: string): DataPaths {
  return {
    root,
    settingsFile: path.join(root, 'config', 'settings.json'),
    accountsFile: path.join(root, 'data', 'accounts.json'),
    profilesDir: path.join(root, 'data', 'profiles'),
    worldsDir: path.join(root, 'data', 'worlds'),
    gameDir: path.join(root, 'data', 'game'),
    iconsDir: path.join(root, 'data', 'icons'),
    runsDir: path.join(root, 'data', 'runs'),
    instanceFile: path.join(root, 'state', 'instance.json'),
    selectionFile: path.join(root, 'state', 'selection.json'),
    devSessionFile: path.join(root, 'state', 'dev-session.json'),
  };
}

export interface RunPaths {
  dir: string;
  eventsFile: string;
  screenshotsDir: string;
  traceFile: string;
}

export function runPaths(paths: DataPaths, runId: string): RunPaths {
  const dir = path.join(paths.runsDir, runId);
  return {
    dir,
    eventsFile: path.join(dir, 'events.jsonl'),
    screenshotsDir: path.join(dir, 'screenshots'),
    traceFile: path.join(dir, 'trace.zip'),
  };
}

/** `%LOCALAPPDATA%\Druid`, unless the DRUID_HOME environment variable points elsewhere. */
export function defaultDataDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.DRUID_HOME) return path.resolve(env.DRUID_HOME);
  const localAppData = env.LOCALAPPDATA ?? path.join(homedir(), 'AppData', 'Local');
  return path.join(localAppData, 'Druid');
}

/** Matches ids made by {@link createRunId}, e.g. `20261126-191530-k3x9`. */
export const RUN_ID_PATTERN = /^\d{8}-\d{6}-[a-z0-9]{4}$/;

/** A sortable, readable run id: local date and time plus a random suffix. */
export function createRunId(now = new Date(), random: () => number = Math.random): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  const date = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const suffix = random().toString(36).slice(2, 6).padEnd(4, '0');
  return `${date}-${time}-${suffix}`;
}
