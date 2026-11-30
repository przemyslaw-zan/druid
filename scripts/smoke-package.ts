// Checks the packaged app the way a user runs it: starts dist/Druid/Druid.exe with a
// throwaway data folder and no Node.js on PATH, then checks the UI and the API. Starting
// at all proves that the bundle loads Playwright from app/node_modules. It opens no login
// window: that needs a player, and the integration tests cover it. Run `pnpm package` first.
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  AccountListSchema,
  HealthSchema,
  MapOverviewSchema,
  SettingsSchema,
} from '../packages/shared/src/index';

const exe = path.resolve(import.meta.dirname, '..', 'dist', 'Druid', 'Druid.exe');

async function main(): Promise<void> {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'druid-smoke-'));
  // Only Windows' own folders on PATH, to prove that no Node.js or npm is needed.
  const windows = process.env.SystemRoot ?? 'C:\\Windows';
  const child = spawn(exe, [], {
    env: {
      ...process.env,
      PATH: [`${windows}\\System32`, windows, `${windows}\\System32\\Wbem`].join(';'),
      DRUID_HOME: dataDir,
      DRUID_PORT: '0',
      DRUID_NO_OPEN: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
  child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));

  try {
    const url = await waitFor(() => /(http:\/\/127\.0\.0\.1:\d+)/.exec(output)?.[1], 30_000);
    console.log(`Druid.exe is serving ${url}`);
    check(output.includes('działa pod adresem'), 'the console speaks Polish');

    HealthSchema.parse(await getJson(`${url}/api/health`));
    const page = await (await fetch(url)).text();
    check(page.includes('<div id="root">') && page.includes('lang="pl"'), 'the UI is served');

    const settings = SettingsSchema.parse(await getJson(`${url}/api/settings`));
    check(
      settings.language === 'pl' && settings.farming.minimumHaul === 25,
      'settings start at their defaults',
    );
    await send(`${url}/api/settings`, 'PUT', {
      ...settings,
      farming: { ...settings.farming, minimumHaul: 40 },
    });
    const saved = SettingsSchema.parse(await getJson(`${url}/api/settings`));
    check(saved.farming.minimumHaul === 40, 'settings are saved');

    const { accounts } = AccountListSchema.parse(await getJson(`${url}/api/accounts`));
    check(accounts.length === 0, 'there are no accounts yet');

    // Answering at all means the map store (Node's built-in SQLite) loaded in the exe.
    const map = MapOverviewSchema.parse(await getJson(`${url}/api/map`));
    check(map.worlds.length === 0, 'the map mirror waits for an account');

    const events = await fetch(`${url}/api/events`);
    const reader = events.body!.getReader();
    const first = new TextDecoder().decode((await reader.read()).value);
    await reader.cancel();
    check(first.includes('event: status'), 'the live event stream works');
    check(!/Warning/.test(output), 'Node printed no warnings in the console window');

    console.log('\nSmoke test passed.');
  } catch (error) {
    console.error(`\nSmoke test failed. Druid.exe printed:\n${output}`);
    throw error;
  } finally {
    child.kill();
    await rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

function check(condition: boolean, what: string): void {
  if (!condition) throw new Error(`Expected: ${what}`);
  console.log(`  ok: ${what}`);
}

async function getJson(url: string): Promise<unknown> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`GET ${url} answered ${response.status}`);
  return response.json();
}

async function send(url: string, method: string, body?: unknown): Promise<void> {
  const response = await fetch(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${method} ${url} answered ${response.status}`);
}

async function waitFor<T>(probe: () => T | undefined | Promise<T | undefined>, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`Timed out after ${timeoutMs} ms.`);
    await sleep(250);
  }
}

await main();
