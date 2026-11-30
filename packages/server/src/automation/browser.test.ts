import type { BrowserContext } from 'playwright-core';
import { describe, expect, it, vi } from 'vitest';
import { UserFacingError } from '../errors';
import { isMissingBrowserError, launchInstalledBrowser, type LaunchFn } from './browser';

const context = {} as BrowserContext;
const profileDir = 'C:\\data\\profiles\\p1';

/** The message Playwright gives when a channel's browser is not installed. */
function missing(channel: string): Error {
  return new Error(
    `browserType.launchPersistentContext: Chromium distribution '${channel}' is not found at C:\\Program Files\\${channel}.exe\nRun "npx playwright install ${channel}"`,
  );
}

describe('launchInstalledBrowser', () => {
  it('launches Microsoft Edge on the given profile', async () => {
    const launch = vi.fn<LaunchFn>(() => Promise.resolve(context));
    const onFallback = vi.fn();

    await expect(
      launchInstalledBrowser({ headless: true, profileDir }, { launch, onFallback }),
    ).resolves.toBe(context);
    expect(launch).toHaveBeenCalledExactlyOnceWith({
      channel: 'msedge',
      headless: true,
      profileDir,
    });
    expect(onFallback).not.toHaveBeenCalled();
  });

  it('falls back to Google Chrome when Edge has been uninstalled', async () => {
    const launch = vi.fn<LaunchFn>(({ channel }) =>
      channel === 'msedge' ? Promise.reject(missing('msedge')) : Promise.resolve(context),
    );
    const onFallback = vi.fn();

    await expect(
      launchInstalledBrowser({ headless: false, profileDir }, { launch, onFallback }),
    ).resolves.toBe(context);
    expect(launch).toHaveBeenLastCalledWith({ channel: 'chrome', headless: false, profileDir });
    expect(onFallback).toHaveBeenCalledOnce();
  });

  it('passes other launch errors through without trying another browser', async () => {
    const launch = vi.fn<LaunchFn>(() => Promise.reject(new Error('Browser crashed')));

    await expect(
      launchInstalledBrowser({ headless: true, profileDir }, { launch }),
    ).rejects.toThrow('Browser crashed');
    expect(launch).toHaveBeenCalledOnce();
  });

  it('tells the user when neither browser is installed', async () => {
    const launch = vi.fn<LaunchFn>(({ channel }) => Promise.reject(missing(channel)));

    const error = await launchInstalledBrowser({ headless: true, profileDir }, { launch }).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(UserFacingError);
    expect((error as UserFacingError).userMessage).toEqual({ key: 'errors.browserNotFound' });
  });
});

describe('isMissingBrowserError', () => {
  it('only matches the not-installed error', () => {
    expect(isMissingBrowserError(missing('msedge'))).toBe(true);
    expect(isMissingBrowserError(new Error('Timeout 30000ms exceeded'))).toBe(false);
    expect(isMissingBrowserError('not an error')).toBe(false);
  });
});
