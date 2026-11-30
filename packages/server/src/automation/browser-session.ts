import path from 'node:path';
import { message } from '@druid/shared';
import type { Page } from 'playwright-core';
import { errorMessage, UserFacingError } from '../errors';
import { launchInstalledBrowser, type LaunchFn } from './browser';
import type { JobContext } from './controller';

const SCREENSHOT_FILE = 'final.png';

export interface BrowserSessionOptions {
  /** The browser profile to use; it keeps the account logged in. */
  profileDir: string;
  /** Hide the window. Logging in needs it visible, since the player does it. */
  headless: boolean;
  launch?: LaunchFn;
}

/**
 * Runs `use` with a page in a browser on the given profile, then saves a screenshot of
 * the page for the UI. Pressing Stop closes the browser, which ends whatever the page is
 * doing at once. There is deliberately no Playwright trace: it would record the session
 * cookies, and whatever the player types while logging in.
 */
export async function withBrowser<T>(
  ctx: JobContext,
  { profileDir, headless, launch }: BrowserSessionOptions,
  use: (page: Page) => Promise<T>,
): Promise<T> {
  const context = await ctx.step(message('steps.launchBrowser'), () =>
    launchInstalledBrowser(
      { headless, profileDir },
      { launch, onFallback: () => ctx.log('warn', message('logs.browserFallback')) },
    ),
  );
  let closed = false;
  context.on('close', () => {
    closed = true;
  });
  const close = () => context.close().catch(() => undefined);
  ctx.signal.addEventListener('abort', () => void close(), { once: true });

  try {
    const page = context.pages()[0] ?? (await context.newPage());
    try {
      return await use(page);
    } catch (error) {
      // The player closed the window, and nothing more specific has been said about it.
      if (closed && !ctx.signal.aborted && !(error instanceof UserFacingError)) {
        throw new UserFacingError(message('errors.browserClosed'), { cause: error });
      }
      throw error;
    } finally {
      if (!closed && !ctx.signal.aborted) await saveScreenshot(ctx, page);
    }
  } finally {
    await close();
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
