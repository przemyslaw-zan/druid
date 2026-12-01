// A session in an account's game: its pages opened one at a time in Druid's tab of the
// account's browser window, and the game's bot check, which Druid never solves: it brings
// its tab to the front and waits for the player.
import { setTimeout as sleep } from 'node:timers/promises';
import { accountKey, message, type Account, type TranslationKey } from '@druid/shared';
import type { Page } from 'playwright-core';
import { UserFacingError } from '../errors';
import type { AccountStore } from '../storage/account-store';
import { withDruidTab, type BrowserWindows } from './browser-windows';
import type { JobContext } from './controller';
import {
  botCheckOf,
  botCheckQuestShown,
  pageNotRecognised,
  readGameData,
  type BotCheck,
  type GameData,
} from './game-pages';
import type { RestingPage } from './resting-page';

/** A short pause before each page, so that Druid never rushes the game's server. */
export const PAUSE_MS = 3000;
/** How long Druid waits for the player to solve the game's bot check: until they have. */
export const BOT_CHECK_WAIT_MS = Number.POSITIVE_INFINITY;
const POLL_MS = 1000;
/** How long the game may take to answer a form. */
const SUBMIT_TIMEOUT_MS = 15_000;

export interface GameSessionOptions {
  accounts: AccountStore;
  /** The app always uses plemiona.pl; tests point these at a fake copy of the game. */
  siteUrl: string;
  worldUrl: string;
  windows: BrowserWindows;
  pauseMs?: number;
  botCheckWaitMs?: number;
  /**
   * Draws the player's eye to the account's browser window, by its profile folder: in the
   * app, its taskbar button flashes (see flashBrowserWindow).
   */
  attention?: (profileDir: string) => void;
}

/** What to tell the user when the game's bot check ends the run, solved or not. */
export interface BotCheckMessages {
  solved: TranslationKey;
  unsolved: TranslationKey;
}

/** The game asked for its bot check, blocking the game or as a quest; Druid never solves it. */
export class BotCheckShown extends UserFacingError {
  override name = 'BotCheckShown';

  constructor(
    readonly url: string,
    readonly check: BotCheck,
  ) {
    super(message('errors.botCheckShown'));
  }
}

/** The account, if it is saved and plays the world; otherwise the error for the user. */
export async function accountIn(
  accounts: AccountStore,
  username: string,
  world: { id: string; name: string },
): Promise<Account> {
  const account = (await accounts.list()).find(
    (saved) => accountKey(saved.username) === accountKey(username),
  );
  if (!account?.worlds.some((played) => played.id === world.id)) {
    throw new UserFacingError(message('errors.accountNotInWorld', { username, world: world.name }));
  }
  return account;
}

/**
 * Runs `use` with the account's game in Druid's tab of its browser window. If the game shows
 * its bot check, the run ends there: Druid brings its tab to the front and waits, as long as
 * it takes, for the player to solve the check (or to close the tab, or press Stop).
 */
export async function withGame<T>(
  ctx: JobContext,
  options: GameSessionOptions,
  { account, world, botCheck }: { account: Account; world: string; botCheck: BotCheckMessages },
  use: (game: GamePages) => Promise<T>,
): Promise<T> {
  const profileDir = options.accounts.profileDir(account.profile);
  return withDruidTab(ctx, options.windows, profileDir, async (page) => {
    const game = new GamePages(page, {
      world,
      worldUrl: options.worldUrl,
      siteUrl: options.siteUrl,
      username: account.username,
      pauseMs: options.pauseMs ?? PAUSE_MS,
      signal: ctx.signal,
    });
    try {
      return await use(game);
    } catch (error) {
      if (error instanceof BotCheckShown) {
        throw await waitForPlayer(ctx, page, options, botCheck, profileDir, error.check);
      }
      throw error;
    }
  });
}

/**
 * Asks the player to solve the game's bot check in Druid's tab, brought to the front with
 * its window's taskbar button flashing, and waits until they have, or have closed it. Druid
 * never solves it. Returns the error that ends the run.
 */
async function waitForPlayer(
  ctx: JobContext,
  page: Page,
  options: GameSessionOptions,
  messages: BotCheckMessages,
  profileDir: string,
  check: BotCheck,
): Promise<UserFacingError> {
  const waitMs = options.botCheckWaitMs ?? BOT_CHECK_WAIT_MS;
  await page.bringToFront().catch(() => undefined);
  options.attention?.(profileDir);
  // As a quest it is easy to miss: the log says where it is.
  ctx.log('warn', message(check === 'quest' ? 'logs.botCheckQuest' : 'logs.botCheck'));
  const solved = await ctx.step(message('steps.waitForBotCheck'), () =>
    botCheckSolved(page, ctx.signal, waitMs),
  );
  return new UserFacingError(message(solved ? messages.solved : messages.unsolved));
}

/**
 * Waits until the page no longer asks for the check. One asked for as a quest is solved in
 * its dialog, after which the game takes the quest away but leaves the page's mark until
 * the next page: so once its quest has been seen, the quest gone means solved.
 */
async function botCheckSolved(page: Page, signal: AbortSignal, waitMs: number): Promise<boolean> {
  const deadline = Date.now() + waitMs;
  let questSeen = false;
  for (;;) {
    if (page.isClosed()) return false;
    const html = await page.content().catch(() => undefined); // Undefined between two pages.
    if (html !== undefined && readGameData(html)) {
      const check = botCheckOf(html);
      if (check === null) return true;
      if (check === 'quest') {
        if (botCheckQuestShown(html)) questSeen = true;
        else if (questSeen) return true;
      }
    }
    if (Date.now() > deadline) return false;
    await sleep(POLL_MS, undefined, { signal });
  }
}

export interface GamePage {
  html: string;
  data: GameData;
}

/** Opens the game's pages one at a time, stopping at the bot check. */
export class GamePages {
  #village: number | undefined;

  constructor(
    readonly page: Page,
    private readonly options: {
      world: string;
      worldUrl: string;
      siteUrl: string;
      username: string;
      pauseMs: number;
      signal: AbortSignal;
    },
  ) {}

  /**
   * Enters the world: in the game session the window has already, when there is one (the
   * player may be playing in another tab of it), or else through the start page's world
   * link, which starts one; the profile keeps the login.
   */
  async enter(): Promise<GameData> {
    const current = readGameData(
      await this.#visit(new URL('/game.php?screen=overview', this.options.worldUrl)),
    );
    if (current?.world === this.options.world) {
      this.#village = current.village.id;
      return current;
    }
    const html = await this.#visit(
      new URL(`/page/play/${this.options.world}`, this.options.siteUrl),
    );
    const data = this.#gameData(html);
    if (data.world !== this.options.world) throw pageNotRecognised('game.php');
    this.#village = data.village.id;
    return data;
  }

  /** The game as the player opens it, in this world: for a link to it. */
  get gameUrl(): string {
    return new URL('/game.php?screen=overview', this.options.worldUrl).href;
  }

  /**
   * Leaves Druid's tab on its resting page until the next task (see restingPage): the
   * game's page, and its scripts, no longer run in it, and the tab strip shows the player
   * to keep out. Nothing of it reaches the game.
   */
  async rest({ title, html }: RestingPage): Promise<void> {
    if (this.page.url() === 'about:blank' && (await this.page.title()) === title) return;
    await this.page.goto('about:blank');
    await this.page.setContent(html, { waitUntil: 'domcontentloaded' });
  }

  /** Opens game.php with these parameters, in the village the game opened in unless given. */
  async open(params: Record<string, string | number>): Promise<GamePage> {
    const url = new URL('/game.php', this.options.worldUrl);
    url.searchParams.set('village', String(params.village ?? this.#village));
    for (const [name, value] of Object.entries(params)) url.searchParams.set(name, String(value));
    const html = await this.#visit(url);
    return { html, data: this.#gameData(html) };
  }

  /**
   * Does something on the page that leads to another one, such as pressing a form's
   * button, and returns the page it leads to; or the same page, when the game answers on
   * it, as it does when it refuses a command.
   */
  async submit(action: (page: Page) => Promise<void>): Promise<GamePage> {
    await sleep(this.options.pauseMs, undefined, { signal: this.options.signal });
    const before = this.page.url();
    const settled = (promise: Promise<unknown>) =>
      promise.then(
        () => true,
        () => false,
      );
    const left = settled(
      this.page.waitForURL((url) => url.href !== before, {
        waitUntil: 'domcontentloaded',
        timeout: SUBMIT_TIMEOUT_MS,
      }),
    );
    const refused = settled(
      this.page
        .locator('#content_value .error_box')
        .first()
        .waitFor({ state: 'visible', timeout: SUBMIT_TIMEOUT_MS }),
    );
    await action(this.page);
    await Promise.race([left, refused]);
    const html = await this.#content();
    const check = botCheckOf(html);
    if (check) throw new BotCheckShown(this.page.url(), check);
    return { html, data: this.#gameData(html) };
  }

  async #visit(url: URL): Promise<string> {
    await sleep(this.options.pauseMs, undefined, { signal: this.options.signal });
    await this.page.goto(url.href, { waitUntil: 'domcontentloaded' });
    const html = await this.#content();
    const check = botCheckOf(html);
    if (check) throw new BotCheckShown(this.page.url(), check);
    return html;
  }

  /** The page's HTML; a page that navigates on its own (the game reloads some) is let settle. */
  async #content(): Promise<string> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.page.content();
      } catch (error) {
        if (attempt === 5 || this.page.isClosed()) throw error;
        await this.page.waitForLoadState('domcontentloaded').catch(() => undefined);
      }
    }
  }

  #gameData(html: string): GameData {
    const data = readGameData(html);
    if (data) return data;
    // Logged out, the world link leads back to the start page and its login form.
    if (/id="login_form"/.test(html)) {
      throw new UserFacingError(message('errors.loggedOut', { username: this.options.username }));
    }
    throw pageNotRecognised('game.php');
  }
}

// function between(min:number, max:number) {
//   return Math.floor(
//     Math.random() * (max - min) + min
//   )
// }
