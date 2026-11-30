// Everything Druid knows about plemiona.pl's pages. When the site changes, fix it here
// (and in test/fake-plemiona.ts, which copies these pages for the tests).
import { setTimeout as sleep } from 'node:timers/promises';
import { message, type World } from '@druid/shared';
import type { Page } from 'playwright-core';
import { UserFacingError } from '../errors';

/** The site Druid automates. */
export const PLEMIONA_URL = 'https://www.plemiona.pl/';

const SELECTORS = {
  /** Once logged in, the start page greets the player: "Witamy, <player name>". */
  greeting: 'h2',
  /** The first list is "Aktualne światy": the worlds the account plays. */
  worldsList: '.worlds-container',
  world: 'a.world-select',
  activeWorld: '.world_button_active',
} as const;

const GREETING = /^\s*Witamy,\s*(.+?)\s*$/;
const POLL_MS = 250;
/** How long the login window waits for the player. */
export const LOGIN_TIMEOUT_MS = 15 * 60_000;

export async function openStartPage(page: Page, siteUrl: string = PLEMIONA_URL): Promise<void> {
  await page.goto(siteUrl);
}

/**
 * Waits while the player logs in by themselves. Druid only watches for the start page to
 * greet a player; the login form, the captcha and the way of signing in are all theirs.
 */
export async function waitForLogin(
  page: Page,
  { signal, timeoutMs = LOGIN_TIMEOUT_MS }: { signal: AbortSignal; timeoutMs?: number },
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if ((await greetedPlayer(page)) !== undefined) return;
    if (Date.now() > deadline) {
      throw new UserFacingError(message('errors.loginTimedOut', { minutes: timeoutMs / 60_000 }));
    }
    await sleep(POLL_MS, undefined, { signal });
  }
}

/** The name of the logged-in player, from the start page's greeting. */
export async function readPlayerName(page: Page): Promise<string> {
  const name = await greetedPlayer(page);
  if (name === undefined) throw new UserFacingError(message('errors.playerNameNotFound'));
  return name;
}

/** The active worlds in the first worlds list ("Aktualne światy"), once logged in. */
export async function readWorlds(page: Page): Promise<World[]> {
  const links = page
    .locator(SELECTORS.worldsList)
    .first()
    .locator(SELECTORS.world)
    .filter({ has: page.locator(SELECTORS.activeWorld) });
  const worlds = new Map<string, World>();
  for (const link of await links.all()) {
    const name = squash((await link.locator(SELECTORS.activeWorld).first().textContent()) ?? '');
    if (!name) continue;
    const id = worldId((await link.getAttribute('href')) ?? '') ?? name;
    if (!worlds.has(id)) worlds.set(id, { id, name });
  }
  return [...worlds.values()];
}

/** "pl236" from a world link such as /page/play/pl236. */
export function worldId(href: string): string | undefined {
  return /\/play\/([^/?#]+)/.exec(href)?.[1];
}

/** "Gracz_1" from "Witamy, Gracz_1". */
export function playerFromGreeting(text: string): string | undefined {
  return GREETING.exec(text)?.[1];
}

/** The player the page greets, or `undefined` while nobody is logged in. */
async function greetedPlayer(page: Page): Promise<string | undefined> {
  if (page.isClosed()) throw new UserFacingError(message('errors.loginWindowClosed'));
  let headings: string[];
  try {
    headings = await page.locator(SELECTORS.greeting).allTextContents();
  } catch (error) {
    if (page.isClosed()) {
      throw new UserFacingError(message('errors.loginWindowClosed'), { cause: error });
    }
    return undefined; // Between two pages.
  }
  for (const heading of headings) {
    const name = playerFromGreeting(squash(heading));
    if (name) return name;
  }
  return undefined;
}

function squash(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}
