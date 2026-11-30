// The page logic in src/automation/plemiona.ts, driven directly with a real browser
// against the fake site.
import { chromium, type Browser, type Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { readPlayerName, readWorlds, waitForLogin } from '../src/automation/plemiona';
import { UserFacingError } from '../src/errors';
import { logInAs, startFakePlemiona, type FakePlemiona } from './fake-plemiona';

const PLAYER = {
  username: 'Gracz_1',
  password: 'tajne',
  worlds: [
    { id: 'pl236', name: 'Świat 236' },
    { id: 'pl200', name: 'Świat 200', inactive: true },
  ],
};

let browser: Browser;
let site: FakePlemiona;
let page: Page;

beforeAll(async () => {
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  site = await startFakePlemiona([PLAYER]);
});

afterAll(async () => {
  await browser.close();
  await site.close();
});

afterEach(async () => {
  await page.context().close();
});

async function openStartPage(): Promise<Page> {
  page = await (await browser.newContext()).newPage();
  await page.goto(site.url);
  return page;
}

const options = (overrides: { timeoutMs?: number; signal?: AbortSignal } = {}) => ({
  signal: new AbortController().signal,
  ...overrides,
});

async function userMessageOf(promise: Promise<unknown>) {
  const error = await promise.then(
    () => undefined,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(UserFacingError);
  return (error as UserFacingError).userMessage;
}

describe('waitForLogin', () => {
  it('waits while the player logs in, however long they take', async () => {
    const p = await openStartPage();
    let done = false;
    const waiting = waitForLogin(p, options()).then(() => (done = true));

    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(done).toBe(false);
    await logInAs(p, PLAYER);
    await waiting;

    expect(done).toBe(true);
  });

  it('gives up after the time limit', async () => {
    const p = await openStartPage();

    const failure = waitForLogin(p, options({ timeoutMs: 400 }));

    expect(await userMessageOf(failure)).toMatchObject({ key: 'errors.loginTimedOut' });
  });

  it('notices when the player closes the window', async () => {
    const p = await openStartPage();
    const failure = waitForLogin(p, options());

    await p.close();

    expect(await userMessageOf(failure)).toEqual({ key: 'errors.loginWindowClosed' });
  });

  it('stops waiting as soon as the run is stopped', async () => {
    const p = await openStartPage();
    const abort = new AbortController();
    setTimeout(() => abort.abort(), 300);

    await expect(waitForLogin(p, options({ signal: abort.signal }))).rejects.toThrow(/abort/i);
  });
});

describe('reading the account', () => {
  it('reads the player name and the active worlds of the first list only', async () => {
    const p = await openStartPage();
    await logInAs(p, PLAYER);
    await waitForLogin(p, options());

    expect(await readPlayerName(p)).toBe('Gracz_1');
    expect(await readWorlds(p)).toEqual([{ id: 'pl236', name: 'Świat 236' }]);
  });

  it('says so when no player is greeted', async () => {
    const p = await openStartPage();

    expect(await userMessageOf(readPlayerName(p))).toEqual({ key: 'errors.playerNameNotFound' });
  });
});
