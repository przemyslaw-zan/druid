import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import {
  accountKey,
  AccountListSchema,
  message,
  type Account,
  type AccountList,
  type World,
} from '@druid/shared';
import { UserFacingError } from '../errors';
import { readJsonFile, toJson, writeFileAtomic } from './fs-utils';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface AccountToSave {
  username: string;
  worlds: World[];
  /** The browser profile the player logged in with. */
  profile: string;
}

/**
 * Saved accounts: data/accounts.json lists them with their worlds, and each has a browser
 * profile in data/profiles/<profile> that keeps it logged in.
 */
export class AccountStore {
  #queue: Promise<unknown> = Promise.resolve();

  constructor(
    readonly file: string,
    readonly profilesDir: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async list(): Promise<Account[]> {
    return (await this.#read()).accounts;
  }

  /** A name for a new browser profile, and its folder (created by the browser). */
  newProfile(): { profile: string; dir: string } {
    const profile = randomUUID();
    return { profile, dir: this.profileDir(profile) };
  }

  profileDir(profile: string): string {
    // Profiles are deleted by name, so a name must never reach outside data/profiles.
    if (!UUID.test(profile)) throw new Error(`Not a profile name: ${profile}`);
    return path.join(this.profilesDir, profile);
  }

  /**
   * Saves an account, replacing a saved one with the same player name (ignoring letter
   * case) and deleting the replaced one's browser profile.
   */
  save({ username, worlds, profile }: AccountToSave): Promise<{ created: boolean }> {
    const saving = this.#queue.then(async () => {
      const { accounts } = await this.#read();
      const key = accountKey(username);
      const account: Account = {
        username: username.trim(),
        addedAt: this.now().toISOString(),
        worlds,
        profile,
      };
      const index = accounts.findIndex((saved) => accountKey(saved.username) === key);
      const replaced = index === -1 ? undefined : accounts[index];
      const next = index === -1 ? [...accounts, account] : accounts.with(index, account);
      await writeFileAtomic(this.file, toJson({ accounts: next } satisfies AccountList));
      if (replaced && replaced.profile !== profile) await this.removeProfile(replaced.profile);
      return { created: index === -1 };
    });
    // One save at a time, so two saves can't both start from the same list.
    this.#queue = saving.catch(() => undefined);
    return saving;
  }

  /** Deletes a browser profile, e.g. one left by a login that was given up. */
  async removeProfile(profile: string): Promise<void> {
    // The browser may still be letting go of its files for a moment after closing.
    await rm(this.profileDir(profile), {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 200,
    });
  }

  async #read(): Promise<AccountList> {
    const saved = await readJsonFile(
      this.file,
      AccountListSchema,
      () => new UserFacingError(message('errors.accountsFileInvalid', { path: this.file })),
    );
    return saved ?? { accounts: [] };
  }
}
