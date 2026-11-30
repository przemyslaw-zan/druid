import { mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { useTempDir } from '../../test/helpers';
import { UserFacingError } from '../errors';
import { AccountStore } from './account-store';

const tempDir = useTempDir();
const NOW = new Date('2026-11-26T10:00:00.000Z');
const world236 = { id: 'pl236', name: 'Świat 236' };

function setup() {
  const root = tempDir();
  const store = new AccountStore(
    path.join(root, 'data', 'accounts.json'),
    path.join(root, 'data', 'profiles'),
    () => NOW,
  );
  return { store, file: store.file };
}

/** A profile folder with something in it, as the browser leaves it. */
async function makeProfile(store: AccountStore): Promise<string> {
  const { profile, dir } = store.newProfile();
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'Cookies'), 'encrypted');
  return profile;
}

async function profilesOn(store: AccountStore): Promise<string[]> {
  return readdir(store.profilesDir).catch(() => []);
}

describe('AccountStore', () => {
  it('has no accounts before the first is saved', async () => {
    expect(await setup().store.list()).toEqual([]);
  });

  it('gives every new profile its own folder', () => {
    const { store } = setup();

    const first = store.newProfile();
    const second = store.newProfile();

    expect(first.profile).not.toBe(second.profile);
    expect(path.dirname(first.dir)).toBe(store.profilesDir);
  });

  it('saves an account with its worlds and profile', async () => {
    const { store } = setup();
    const profile = await makeProfile(store);

    const result = await store.save({ username: ' Jan ', worlds: [world236], profile });

    expect(result).toEqual({ created: true });
    expect(await store.list()).toEqual([
      { username: 'Jan', addedAt: NOW.toISOString(), worlds: [world236], profile },
    ]);
  });

  it('replaces an account with the same player name and deletes its old profile', async () => {
    const { store } = setup();
    const old = await makeProfile(store);
    await store.save({ username: 'Jan', worlds: [world236], profile: old });
    const other = await makeProfile(store);
    await store.save({ username: 'Ola', worlds: [], profile: other });
    const replacement = await makeProfile(store);

    const result = await store.save({ username: 'jan', worlds: [], profile: replacement });

    expect(result).toEqual({ created: false });
    expect((await store.list()).map((account) => [account.username, account.profile])).toEqual([
      ['jan', replacement],
      ['Ola', other],
    ]);
    expect((await profilesOn(store)).sort()).toEqual([other, replacement].sort());
  });

  it('saves one account at a time, so none is lost when several are saved at once', async () => {
    const { store } = setup();

    await Promise.all(
      ['a', 'b', 'c'].map((username) =>
        store.save({ username, worlds: [], profile: store.newProfile().profile }),
      ),
    );

    expect((await store.list()).map((account) => account.username)).toEqual(['a', 'b', 'c']);
  });

  it('deletes a profile that was given up, and does not mind if it is already gone', async () => {
    const { store } = setup();
    const profile = await makeProfile(store);

    await store.removeProfile(profile);
    await store.removeProfile(profile);

    expect(await profilesOn(store)).toEqual([]);
  });

  it('refuses profile names that could point outside the profiles folder', () => {
    const { store } = setup();

    expect(() => store.profileDir('..\\..\\Windows')).toThrow();
    expect(() => store.profileDir('')).toThrow();
  });

  it('explains a broken accounts file, naming the file', async () => {
    const { store, file } = setup();
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, '{ "accounts": "none" }');

    const error = await store.list().catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(UserFacingError);
    expect((error as UserFacingError).userMessage).toEqual({
      key: 'errors.accountsFileInvalid',
      params: { path: file },
    });
  });
});
