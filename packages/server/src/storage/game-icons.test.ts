import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { GameIcons } from './game-icons';

const SPEAR = 'https://dspl.innogamescdn.com/asset/063e928d/graphic/unit/unit_spear.webp';
const ICON = new Uint8Array([82, 73, 70, 70, 1, 2, 3]);

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function iconStore(answer: () => Response | Promise<Response>) {
  const dir = await mkdtemp(path.join(tmpdir(), 'druid-icons-'));
  dirs.push(dir);
  const asked: string[] = [];
  const fetchImpl = (async (url: string | URL | Request) => {
    asked.push(typeof url === 'string' ? url : url instanceof URL ? url.href : url.url);
    return answer();
  }) as typeof fetch;
  return { icons: new GameIcons(dir, fetchImpl), asked, dir };
}

const image = () => new Response(ICON, { headers: { 'content-type': 'image/webp' } });

describe('GameIcons', () => {
  it('saves an icon once, from where the game shows it, and serves it', async () => {
    const { icons, asked } = await iconStore(image);

    await icons.save({ spear: SPEAR });
    await icons.save({ spear: SPEAR });

    expect(asked).toEqual([SPEAR]);
    expect(await icons.read('spear')).toEqual({ bytes: ICON, type: 'image/webp' });
    expect(await icons.read('sword')).toBeUndefined();
  });

  it('asks only the game’s own image servers, for images', async () => {
    const { icons, asked } = await iconStore(image);

    await icons.save({
      spear: 'https://example.com/graphic/unit/unit_spear.webp',
      sword: 'http://dspl.innogamescdn.com/asset/1/graphic/unit/unit_sword.webp',
      axe: 'https://dspl.innogamescdn.com/asset/1/graphic/unit/unit_axe.gif',
      '../x': SPEAR,
    });

    expect(asked).toEqual([]);
  });

  it('keeps nothing of an answer that isn’t an icon, and never fails', async () => {
    const page = await iconStore(
      () => new Response('<html>', { headers: { 'content-type': 'text/html' } }),
    );
    await page.icons.save({ spear: SPEAR });
    expect(await readdir(page.dir).catch(() => [])).toEqual([]);

    const down = await iconStore(() => Promise.reject(new Error('offline')));
    await down.icons.save({ spear: SPEAR });
    expect(await down.icons.read('spear')).toBeUndefined();
  });
});
