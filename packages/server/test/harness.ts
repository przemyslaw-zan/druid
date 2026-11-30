import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { RunStatus } from '@druid/shared';
import type { BrowserContext, Page } from 'playwright-core';
import { startApp, type RunningApp } from '../src/app';
import { launchChromium, type LaunchFn } from '../src/automation/browser';
import { logInAs, startFakePlemiona, type FakeAccount, type FakePlemiona } from './fake-plemiona';

/**
 * The real server and a real Edge on a fake copy of plemiona.pl, in a temp data folder.
 * Nobody sits at the screen during tests, so the login window stays hidden and the test
 * plays the player in it.
 */
export interface Harness {
  app: RunningApp;
  site: FakePlemiona;
  dataDir: string;
  request(pathname: string, init?: RequestInit): Promise<Response>;
  /** Asks the API to add an account, which opens a login window. */
  startAddingAccount(): Promise<Response>;
  /** The page of the next browser window Druid opens, once it shows the site. */
  nextWindow(): Promise<Page>;
  /** Adds an account the way a player does: start, log in in the window, wait for the end. */
  addAccount(account: FakeAccount): Promise<RunStatus>;
  /** Every browser Druid started, with whether it asked for it hidden (tests hide them all). */
  readonly launches: { headless: boolean }[];
  /** Each browser Druid launched, the latest last: its first tab is Druid's. */
  readonly contexts: BrowserContext[];
  /** The profile folders whose browser window Druid called the player to. */
  readonly attentions: string[];
  /** The next browser Druid starts. */
  nextBrowser(): Promise<BrowserContext>;
  /** Asks the API to read the game in a world on an account, and waits for the run to end. */
  readGame(username: string, world?: string): Promise<RunStatus>;
  close(): Promise<void>;
}

export async function startHarness(accounts: FakeAccount[]): Promise<Harness> {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'druid-integration-'));
  const site = await startFakePlemiona(accounts);
  const waiting: ((context: BrowserContext) => void)[] = [];
  const launches: { headless: boolean }[] = [];
  /** Each browser Druid launched, the latest last: its first tab is Druid's. */
  const contexts: BrowserContext[] = [];
  /** The profile folders whose browser window Druid called the player to. */
  const attentions: string[] = [];
  const launch: LaunchFn = async (options) => {
    launches.push({ headless: options.headless });
    const context = await launchChromium({ ...options, headless: true });
    contexts.push(context);
    waiting.shift()?.(context);
    return context;
  };
  // Every world is served by the fake site too. The map mirror checks only when a test
  // asks it to, reading the game doesn't pause between pages, and a farming loop turned on
  // starts its first cycle at once.
  const app = await startApp({
    dataDir,
    port: 0,
    siteUrl: site.url,
    worldUrl: () => site.url,
    launch,
    map: { manual: true },
    game: { pauseMs: 0, attention: (profileDir) => attentions.push(profileDir) },
    farm: { manual: true, delays: { start: 0 } },
  });
  const request = (pathname: string, init?: RequestInit) => fetch(`${app.url}${pathname}`, init);
  const startAddingAccount = () => request('/api/accounts', { method: 'POST' });

  const nextBrowser = () => new Promise<BrowserContext>((resolve) => waiting.push(resolve));
  const nextWindow = async () => {
    const context = await nextBrowser();
    const page = context.pages()[0] ?? (await context.waitForEvent('page'));
    await page.waitForURL(site.url);
    return page;
  };

  return {
    app,
    site,
    dataDir,
    request,
    startAddingAccount,
    nextWindow,
    launches,
    contexts,
    attentions,
    nextBrowser,
    async addAccount(account) {
      const window = nextWindow();
      const response = await startAddingAccount();
      if (response.status !== 202) throw new Error(`Adding failed: ${await response.text()}`);
      await logInAs(await window, account);
      await app.controller.whenIdle();
      return app.controller.status;
    },
    async readGame(username, world = 'pl236') {
      const response = await request(`/api/game/${world}/read`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username }),
      });
      if (response.status !== 202) throw new Error(`Reading failed: ${await response.text()}`);
      await app.controller.whenIdle();
      return app.controller.status;
    },
    async close() {
      await app.close();
      await site.close();
      await rm(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    },
  };
}
