// Development entry point (`pnpm dev`). The UI is served by Vite on port 5173 and
// proxies /api to this server; data lives in .data/ at the repository root.
import path from 'node:path';
import { createTranslator } from '@druid/shared';
import { startApp } from './app';
import { dataPaths } from './storage/paths';
import { SettingsStore } from './storage/settings-store';
import { onShutdown } from './util/shutdown';
import { APP_VERSION } from './version';

const repoRoot = path.resolve(import.meta.dirname, '../../..');
const dataDir = path.resolve(process.env.DRUID_HOME ?? path.join(repoRoot, '.data'));
const port = Number(process.env.DRUID_PORT ?? 4000);

const { t } = createTranslator(await new SettingsStore(dataPaths(dataDir).settingsFile).language());
// Vite serves the UI in development.
const uiUrl = 'http://127.0.0.1:5173';
const app = await startApp({ dataDir, port, uiUrl: `${uiUrl}/` });
console.log(t('console.running', { version: APP_VERSION, url: app.url }));
console.log(t('console.devUi', { url: uiUrl }));
console.log(t('console.dataFolder', { path: dataDir }));
onShutdown(t('console.stopping'), () => app.close());
