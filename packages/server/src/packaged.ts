import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { createTranslator, HealthSchema } from '@druid/shared';
import { startApp, type RunningApp } from './app';
import { isAddressInUse } from './http/server';
import { writeFileAtomic } from './storage/fs-utils';
import { dataPaths, defaultDataDir } from './storage/paths';
import { SettingsStore } from './storage/settings-store';
import { openInDefaultBrowser } from './util/open-browser';
import { onShutdown } from './util/shutdown';
import { APP_VERSION } from './version';

/** Used while it is free, so the address stays the same between launches. */
const PREFERRED_PORT = 47800;

export interface PackagedOptions {
  /** The folder next to Druid.exe holding server.cjs, ui/ and node_modules/. */
  appDir: string;
}

/**
 * What Druid.exe does (see launcher.ts): start the server for the user's data folder
 * and open the UI. Launching it again just reopens the UI of the running copy.
 *
 * Environment overrides: DRUID_HOME (data folder), DRUID_PORT, DRUID_NO_OPEN=1.
 */
export async function runPackaged({ appDir }: PackagedOptions): Promise<void> {
  const env = process.env;
  const openBrowser = env.DRUID_NO_OPEN !== '1';
  const dataDir = defaultDataDir(env);
  const paths = dataPaths(dataDir);
  const { t } = createTranslator(await new SettingsStore(paths.settingsFile).language());

  const runningUrl = await findRunningInstance(paths.instanceFile);
  if (runningUrl) {
    console.log(t('console.alreadyRunning', { url: runningUrl }));
    if (openBrowser) openInDefaultBrowser(runningUrl);
    return;
  }

  const options = { dataDir, uiDir: path.join(appDir, 'ui'), version: APP_VERSION };
  let app: RunningApp;
  try {
    app = await startApp({ ...options, port: Number(env.DRUID_PORT ?? PREFERRED_PORT) });
  } catch (error) {
    if (!isAddressInUse(error)) throw error;
    app = await startApp({ ...options, port: 0 });
  }

  await writeFileAtomic(paths.instanceFile, JSON.stringify({ url: app.url, pid: process.pid }));
  console.log(t('console.running', { version: APP_VERSION, url: app.url }));
  console.log(t('console.dataFolder', { path: dataDir }));
  console.log(t('console.closeToStop'));
  if (openBrowser) openInDefaultBrowser(app.url);

  onShutdown(t('console.stopping'), async () => {
    await app.close();
    await rm(paths.instanceFile, { force: true });
  });
}

/** The URL of a Druid that is already running for this data folder, if there is one. */
async function findRunningInstance(instanceFile: string): Promise<string | undefined> {
  let url: unknown;
  try {
    ({ url } = JSON.parse(await readFile(instanceFile, 'utf8')) as { url?: unknown });
  } catch {
    return undefined;
  }
  if (typeof url !== 'string') return undefined;
  try {
    const response = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(1500) });
    return HealthSchema.safeParse(await response.json()).success ? url : undefined;
  } catch {
    return undefined;
  }
}
