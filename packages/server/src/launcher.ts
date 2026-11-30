// The script embedded in Druid.exe (a Node.js single executable application), bundled
// on its own by scripts/package.ts. It loads the app from the "app" folder next to the exe,
// so Playwright stays as ordinary files on disk.
import { createRequire } from 'node:module';
import path from 'node:path';
import { createTranslator, DEFAULT_LANGUAGE } from '@druid/shared/i18n';

interface ServerBundle {
  runPackaged(options: { appDir: string }): Promise<void>;
}

process.setSourceMapsEnabled(true);

const appDir = path.join(path.dirname(process.execPath), 'app');
const requireFromApp = createRequire(path.join(appDir, 'server.cjs'));

Promise.resolve()
  .then(() => (requireFromApp('./server.cjs') as ServerBundle).runPackaged({ appDir }))
  .catch((error: unknown) => {
    // The settings may be what failed, so this uses the default language.
    const { t } = createTranslator(DEFAULT_LANGUAGE);
    console.error(`\n${t('console.startFailed')}\n`);
    console.error(error);
    // Keep the window open so the message can be read when started by double-click.
    console.error(`\n${t('console.pressEnter')}`);
    process.stdin.resume();
    process.stdin.once('data', () => process.exit(1));
  });
