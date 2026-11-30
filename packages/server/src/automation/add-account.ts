import { accountKey, message } from '@druid/shared';
import type { AccountStore } from '../storage/account-store';
import type { LaunchFn } from './browser';
import { withBrowser } from './browser-session';
import type { BrowserWindows } from './browser-windows';
import type { RunTask } from './controller';
import {
  LOGIN_TIMEOUT_MS,
  openStartPage,
  readPlayerName,
  readWorlds,
  waitForLogin,
} from './plemiona';

export interface AddAccountOptions {
  accounts: AccountStore;
  /** The accounts' browser windows: one on a replaced profile is closed. */
  windows?: BrowserWindows;
  /** The app always uses plemiona.pl; tests point this at a fake copy of its pages. */
  siteUrl?: string;
  launch?: LaunchFn;
}

/**
 * Opens plemiona.pl in a visible window on a new browser profile and waits for the player
 * to log in by themselves. Then it saves the account (player name, worlds and the profile,
 * which keeps it logged in). A login that is given up leaves nothing behind.
 */
export function addAccountTask({ accounts, windows, siteUrl, launch }: AddAccountOptions): RunTask {
  return {
    title: message('runs.addAccount'),
    job: async (ctx) => {
      const { profile, dir } = accounts.newProfile();
      let saved = false;
      try {
        const found = await withBrowser(
          ctx,
          { profileDir: dir, headless: false, launch },
          async (page) => {
            await ctx.step(message('steps.openSite'), () => openStartPage(page, siteUrl));
            ctx.log('info', message('logs.logInInWindow', { minutes: LOGIN_TIMEOUT_MS / 60_000 }));
            await ctx.step(message('steps.waitForLogin'), () =>
              waitForLogin(page, { signal: ctx.signal }),
            );
            return ctx.step(message('steps.readAccount'), async () => ({
              username: await readPlayerName(page),
              worlds: await readWorlds(page),
            }));
          },
        );

        const { username, worlds } = found;
        ctx.log(
          'info',
          worlds.length > 0
            ? message('logs.worldsFound', {
                count: worlds.length,
                worlds: worlds.map((world) => world.name).join(', '),
              })
            : message('logs.noWorlds'),
        );
        ctx.signal.throwIfAborted();
        const { created } = await ctx.step(message('steps.saveAccount'), async () => {
          // An account added again gets the new profile; its window on the old one closes
          // first, so the old profile can be deleted.
          const replaced = (await accounts.list()).find(
            (saved) => accountKey(saved.username) === accountKey(username),
          );
          if (replaced && replaced.profile !== profile) {
            await windows?.close(accounts.profileDir(replaced.profile));
          }
          return accounts.save({ username, worlds, profile });
        });
        saved = true;
        ctx.log(
          'info',
          message(created ? 'logs.accountAdded' : 'logs.accountUpdated', { username }),
        );
      } finally {
        if (!saved) await accounts.removeProfile(profile);
      }
    },
  };
}
