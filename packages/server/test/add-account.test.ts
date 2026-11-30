import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { AccountListSchema, type RunEvent } from '@druid/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { launchChromium } from '../src/automation/browser';
import { dataPaths, runPaths } from '../src/storage/paths';
import { logInAs } from './fake-plemiona';
import { readJsonLines } from './helpers';
import { startHarness, type Harness } from './harness';

let harness: Harness | undefined;

afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

const PLAYER = {
  username: 'Gracz_1',
  password: 'tajne hasło',
  worlds: [
    { id: 'pl236', name: 'Świat 236' },
    { id: 'pl200', name: 'Świat 200', inactive: true },
    { id: 'pl230', name: 'Świat 230' },
  ],
};

async function savedAccounts(h: Harness) {
  return AccountListSchema.parse(await (await h.request('/api/accounts')).json()).accounts;
}

async function eventsOf(h: Harness, runId: string): Promise<RunEvent[]> {
  const { eventsFile } = runPaths(dataPaths(h.dataDir), runId);
  return (await readJsonLines(eventsFile)) as RunEvent[];
}

async function profiles(h: Harness): Promise<string[]> {
  return readdir(dataPaths(h.dataDir).profilesDir).catch(() => []);
}

/** Every file Druid wrote to the data folder, except the browser profiles. */
async function dataFiles(h: Harness): Promise<string[]> {
  const entries = await readdir(h.dataDir, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && !entry.parentPath.includes(`${path.sep}profiles`))
    .map((entry) => path.join(entry.parentPath, entry.name));
}

describe('adding an account', () => {
  it('waits for the player to log in, then saves the player, worlds and profile', async () => {
    harness = await startHarness([PLAYER]);

    const status = await harness.addAccount(PLAYER);

    expect(status.lastRun).toMatchObject({ outcome: 'completed' });
    const [account, ...others] = await savedAccounts(harness);
    expect(others).toEqual([]);
    expect(account).toMatchObject({
      username: 'Gracz_1',
      worlds: [
        { id: 'pl236', name: 'Świat 236' },
        { id: 'pl230', name: 'Świat 230' },
      ],
    });
    expect(await profiles(harness)).toEqual([account!.profile]);

    const events = await eventsOf(harness, status.lastRun!.runId);
    expect(
      events.filter((event) => event.type === 'step_started').map((event) => event.step.key),
    ).toEqual([
      'steps.launchBrowser',
      'steps.openSite',
      'steps.waitForLogin',
      'steps.readAccount',
      'steps.saveAccount',
    ]);
    expect(events).toContainEqual(
      expect.objectContaining({
        type: 'log',
        message: { key: 'logs.logInInWindow', params: { minutes: 15 } },
      }),
    );
    expect(events).toContainEqual(expect.objectContaining({ type: 'screenshot' }));
  });

  it('never writes the password anywhere in the data folder', async () => {
    harness = await startHarness([PLAYER]);

    await harness.addAccount(PLAYER);

    for (const file of await dataFiles(harness)) {
      expect(await readFile(file, 'latin1'), file).not.toContain('tajne');
    }
  });

  it('keeps the account logged in, in its profile, after the browser has closed', async () => {
    harness = await startHarness([PLAYER]);
    await harness.addAccount(PLAYER);
    const [account] = await savedAccounts(harness);

    const context = await launchChromium({
      channel: 'msedge',
      headless: true,
      profileDir: harness.app.accounts.profileDir(account!.profile),
    });
    try {
      const page = context.pages()[0] ?? (await context.newPage());
      await page.goto(harness.site.url);

      expect(await page.locator('h2').first().textContent()).toBe('Witamy, Gracz_1');
    } finally {
      await context.close();
    }
  });

  it('updates an account the player logs into again, replacing its profile', async () => {
    harness = await startHarness([PLAYER]);
    await harness.addAccount(PLAYER);
    const [first] = await savedAccounts(harness);

    const status = await harness.addAccount(PLAYER);

    const [second, ...others] = await savedAccounts(harness);
    expect(others).toEqual([]);
    expect(second!.profile).not.toBe(first!.profile);
    expect(await profiles(harness)).toEqual([second!.profile]);
    expect(await eventsOf(harness, status.lastRun!.runId)).toContainEqual(
      expect.objectContaining({
        type: 'log',
        message: { key: 'logs.accountUpdated', params: { username: 'Gracz_1' } },
      }),
    );
  });

  it('gives up, leaving nothing behind, when the player closes the window', async () => {
    harness = await startHarness([PLAYER]);
    const window = harness.nextWindow();

    expect((await harness.startAddingAccount()).status).toBe(202);
    await (await window).context().close();
    await harness.app.controller.whenIdle();

    expect(harness.app.controller.status.lastRun).toMatchObject({
      outcome: 'failed',
      error: { key: 'errors.loginWindowClosed' },
    });
    expect(await savedAccounts(harness)).toEqual([]);
    expect(await profiles(harness)).toEqual([]);
  });

  it('stops waiting when asked, leaving nothing behind', async () => {
    harness = await startHarness([PLAYER]);
    const window = harness.nextWindow();
    await harness.startAddingAccount();
    await window;

    await harness.request('/api/run/stop', { method: 'POST' });

    expect(harness.app.controller.status.lastRun).toMatchObject({ outcome: 'stopped' });
    expect(harness.app.controller.status.lastRun?.error).toBeUndefined();
    expect(await savedAccounts(harness)).toEqual([]);
    expect(await profiles(harness)).toEqual([]);
  });

  it('keeps waiting after a wrong password, until the player gets it right', async () => {
    harness = await startHarness([PLAYER]);
    const window = harness.nextWindow();
    await harness.startAddingAccount();
    const page = await window;

    await logInAs(page, { ...PLAYER, password: 'zle' });
    await page.locator('.error-box').waitFor();
    expect(harness.app.controller.status.state).toBe('running');
    await logInAs(page, PLAYER);
    await harness.app.controller.whenIdle();

    expect(harness.app.controller.status.lastRun?.outcome).toBe('completed');
    expect(await savedAccounts(harness)).toHaveLength(1);
  });

  it('refuses to open a second login window while one is open', async () => {
    harness = await startHarness([PLAYER]);
    const window = harness.nextWindow();

    const first = await harness.startAddingAccount();
    const second = await harness.startAddingAccount();

    expect(first.status).toBe(202);
    expect(second.status).toBe(409);
    expect(await second.json()).toEqual({ error: { key: 'api.runInProgress' } });
    await logInAs(await window, PLAYER);
    await harness.app.controller.whenIdle();
  });
});
