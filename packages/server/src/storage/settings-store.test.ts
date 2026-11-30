import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { defaultSettings } from '@druid/shared';
import { describe, expect, it } from 'vitest';
import { useTempDir } from '../../test/helpers';
import { UserFacingError } from '../errors';
import { SettingsStore } from './settings-store';

const tempDir = useTempDir();

function storeIn(dir: string) {
  const file = path.join(dir, 'config', 'settings.json');
  return { file, store: new SettingsStore(file) };
}

async function writeSettingsFile(file: string, text: string) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, text);
}

describe('SettingsStore', () => {
  it('returns the defaults when no file exists yet', async () => {
    const { store } = storeIn(tempDir());

    expect(await store.load()).toEqual(defaultSettings());
  });

  it('saves settings as readable JSON and loads them back', async () => {
    const { store, file } = storeIn(tempDir());
    const settings = {
      ...defaultSettings(),
      farming: { ...defaultSettings().farming, minimumHaul: 40 },
    };

    await store.save(settings);

    expect(await store.load()).toEqual(settings);
    expect(await readFile(file, 'utf8')).toMatch(/^\{\n {2}"language": "pl",\n {2}"farming": \{/);
  });

  it('reads a file saved by Notepad with a byte order mark', async () => {
    const { store, file } = storeIn(tempDir());
    await writeSettingsFile(file, '﻿{ "farming": { "minimumHaul": 40 } }');

    expect((await store.load()).farming.minimumHaul).toBe(40);
  });

  it.each([
    ['not JSON', '{ nope'],
    ['the wrong shape', '{ "language": 7 }'],
  ])('explains a file that is %s, naming the file', async (_, text) => {
    const { store, file } = storeIn(tempDir());
    await writeSettingsFile(file, text);

    const error = await store.load().catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(UserFacingError);
    expect((error as UserFacingError).userMessage).toEqual({
      key: 'errors.settingsFileInvalid',
      params: { path: file },
    });
  });

  it('falls back to the default language for console messages when the file is broken', async () => {
    const { store, file } = storeIn(tempDir());
    await writeSettingsFile(file, '{ nope');

    expect(await store.language()).toBe('pl');
  });
});
