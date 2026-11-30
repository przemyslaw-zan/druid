import { message } from '@druid/shared';
import { chromium, type BrowserContext } from 'playwright-core';
import { UserFacingError } from '../errors';

/** Tried in this order. Edge comes with Windows, but in the EU it can be uninstalled. */
export const BROWSER_CHANNELS = ['msedge', 'chrome'] as const;
export type BrowserChannel = (typeof BROWSER_CHANNELS)[number];

export interface LaunchOptions {
  channel: BrowserChannel;
  headless: boolean;
  /** The browser profile folder, which keeps the login between runs. */
  profileDir: string;
}

/** Starts a browser on a profile. Tests swap it to keep windows hidden. */
export type LaunchFn = (options: LaunchOptions) => Promise<BrowserContext>;

export const launchChromium: LaunchFn = ({ channel, headless, profileDir }) =>
  chromium.launchPersistentContext(profileDir, {
    channel,
    headless,
    locale: 'pl-PL',
    // A visible window keeps the size the player gives it; a hidden one gets a fixed size.
    viewport: headless ? { width: 1280, height: 800 } : null,
    // Playwright turns the browser's sandbox off unless asked; the player logs in and plays
    // in these windows, so they keep it, like any Edge window (and show no warning about it).
    chromiumSandbox: true,
  });

/** True for Playwright's "that browser isn't installed" error. */
export function isMissingBrowserError(error: unknown): boolean {
  return error instanceof Error && /distribution '[^']+' is not found/.test(error.message);
}

/** Launches the installed Microsoft Edge, or Google Chrome when Edge is missing. */
export async function launchInstalledBrowser(
  { headless, profileDir }: { headless: boolean; profileDir: string },
  { launch = launchChromium, onFallback }: { launch?: LaunchFn; onFallback?: () => void } = {},
): Promise<BrowserContext> {
  for (const [index, channel] of BROWSER_CHANNELS.entries()) {
    try {
      const context = await launch({ channel, headless, profileDir });
      if (index > 0) onFallback?.();
      return context;
    } catch (error) {
      if (!isMissingBrowserError(error)) throw error;
    }
  }
  throw new UserFacingError(message('errors.browserNotFound'));
}
