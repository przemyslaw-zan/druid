// Development entry point (`pnpm dev`). The UI is served by Vite on port 5173, which opens
// it in the default browser and proxies /api to this server; data lives in .data/ at the
// repository root.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createTranslator } from '@druid/shared';
import { startApp } from './app';
import { writeFileAtomic } from './storage/fs-utils';
import { dataPaths } from './storage/paths';
import { SettingsStore } from './storage/settings-store';
import { onShutdown } from './util/shutdown';
import { APP_VERSION } from './version';

const repoRoot = path.resolve(import.meta.dirname, '../../..');
const dataDir = path.resolve(process.env.DRUID_HOME ?? path.join(repoRoot, '.data'));
const port = Number(process.env.DRUID_PORT ?? 4000);
const paths = dataPaths(dataDir);

const { t } = createTranslator(await new SettingsStore(paths.settingsFile).language());
// Vite serves the UI in development.
const uiUrl = 'http://127.0.0.1:5173';
const app = await startApp({
  dataDir,
  port,
  uiUrl: `${uiUrl}/`,
  farm: { resume: await restartedByWatcher(paths.devSessionFile) },
});
console.log(t('console.running', { version: APP_VERSION, url: app.url }));
console.log(t('console.devUi', { url: uiUrl }));
console.log(t('console.dataFolder', { path: dataDir }));
onShutdown(t('console.stopping'), () => app.close());

/**
 * Whether tsx watch is starting the server again after a change to the code: the watcher,
 * this process's parent, is the one that started it last time. Farming then carries on;
 * a new `pnpm dev` is a launch like the exe's, with farming off.
 */
async function restartedByWatcher(file: string): Promise<boolean> {
  const watcher = process.ppid;
  let last: unknown;
  try {
    ({ watcher: last } = JSON.parse(await readFile(file, 'utf8')) as { watcher?: unknown });
  } catch {
    last = undefined;
  }
  await writeFileAtomic(file, JSON.stringify({ watcher }));
  return last === watcher;
}
