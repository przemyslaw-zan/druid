import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { useTempDir } from '../../test/helpers';
import { SelectionStore } from './selection-store';

const tempDir = useTempDir();

function storeIn(dir: string) {
  const file = path.join(dir, 'state', 'selection.json');
  return { file, store: new SelectionStore(file) };
}

describe('SelectionStore', () => {
  it('has no selection before the first', async () => {
    expect(await storeIn(tempDir()).store.load()).toBeNull();
  });

  it('keeps the account and world chosen last, for the next launch', async () => {
    const { file, store } = storeIn(tempDir());

    await store.save({ username: 'Gracz_1', world: 'pl236' });

    expect(await new SelectionStore(file).load()).toEqual({ username: 'Gracz_1', world: 'pl236' });
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({
      username: 'Gracz_1',
      world: 'pl236',
    });
  });

  it('takes a file it can’t read as no selection', async () => {
    const { file, store } = storeIn(tempDir());
    await mkdir(path.dirname(file), { recursive: true });

    await writeFile(file, '{ not json');
    expect(await store.load()).toBeNull();
    await writeFile(file, JSON.stringify({ username: 'Gracz_1', world: '../etc' }));
    expect(await store.load()).toBeNull();
  });
});
