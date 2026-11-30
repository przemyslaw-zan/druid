// The accounts' browser windows. Each account's window opens, visible, the first time Druid
// needs its game and stays open after: the player can play in it (in a tab of their own),
// solve the game's bot check in it, and isn't logged out of another browser every time
// Druid looks at the game. Druid works in one tab of its own, so the player's tabs are
// never navigated; and that tab stays, since a new tab would take the player's place in
// front each time.
import path from 'node:path';
import { message } from '@druid/shared';
import type { BrowserContext, Page } from 'playwright-core';
import { errorMessage, UserFacingError } from '../errors';
import { launchInstalledBrowser, type LaunchFn } from './browser';
import type { JobContext } from './controller';

const SCREENSHOT_FILE = 'final.png';

interface Window {
  context: BrowserContext;
  /** Druid's tab. */
  tab: Page | undefined;
}

export class BrowserWindows {
  readonly #windows = new Map<string, Window>();

  constructor(private readonly launch?: LaunchFn) {}

  /** Whether the profile's window is open. */
  isOpen(profileDir: string): boolean {
    return this.#windows.has(path.resolve(profileDir));
  }

  /**
   * Druid's tab in the profile's window, opening the window if it isn't open (the player may
   * have closed it), and the tab if the player closed that.
   */
  async tab(profileDir: string, onFallback?: () => void): Promise<Page> {
    const key = path.resolve(profileDir);
    let window = this.#windows.get(key);
    if (!window) {
      const context = await launchInstalledBrowser(
        { headless: false, profileDir },
        { launch: this.launch, onFallback },
      );
      const opened: Window = { context, tab: context.pages()[0] };
      context.on('close', () => {
        if (this.#windows.get(key) === opened) this.#windows.delete(key);
      });
      this.#windows.set(key, opened);
      window = opened;
    }
    if (!window.tab || window.tab.isClosed()) window.tab = await window.context.newPage();
    return window.tab;
  }

  /** Closes the profile's window, e.g. before its profile is deleted. */
  async close(profileDir: string): Promise<void> {
    const window = this.#windows.get(path.resolve(profileDir));
    this.#windows.delete(path.resolve(profileDir));
    await window?.context.close().catch(() => undefined);
  }

  /** Closes every window, when Druid stops. */
  async closeAll(): Promise<void> {
    const windows = [...this.#windows.values()];
    this.#windows.clear();
    await Promise.all(windows.map((window) => window.context.close().catch(() => undefined)));
  }
}

/**
 * Runs `use` in Druid's tab of the profile's window, then saves a screenshot of it for the
 * UI. The window stays open. Pressing Stop closes Druid's tab, which ends whatever the
 * page is doing at once, and leaves the player's tabs alone.
 */
export async function withDruidTab<T>(
  ctx: JobContext,
  windows: BrowserWindows,
  profileDir: string,
  use: (page: Page) => Promise<T>,
): Promise<T> {
  const open = () =>
    windows.tab(profileDir, () => ctx.log('warn', message('logs.browserFallback')));
  const page = windows.isOpen(profileDir)
    ? await open()
    : await ctx.step(message('steps.launchBrowser'), open);
  const stop = () => void page.close().catch(() => undefined);
  ctx.signal.addEventListener('abort', stop, { once: true });
  try {
    return await use(page);
  } catch (error) {
    // The player closed the window or the tab, and nothing more specific has been said.
    if (page.isClosed() && !ctx.signal.aborted && !(error instanceof UserFacingError)) {
      throw new UserFacingError(message('errors.browserClosed'), { cause: error });
    }
    throw error;
  } finally {
    ctx.signal.removeEventListener('abort', stop);
    // Stopped: the tab is gone before the run ends.
    if (ctx.signal.aborted) await page.close().catch(() => undefined);
    else if (!page.isClosed()) await saveScreenshot(ctx, page);
  }
}

async function saveScreenshot(ctx: JobContext, page: Page): Promise<void> {
  try {
    await page.screenshot({ path: path.join(ctx.paths.screenshotsDir, SCREENSHOT_FILE) });
    ctx.reportScreenshot(SCREENSHOT_FILE);
  } catch (error) {
    ctx.log('warn', message('logs.screenshotFailed', { detail: errorMessage(error) }));
  }
}
