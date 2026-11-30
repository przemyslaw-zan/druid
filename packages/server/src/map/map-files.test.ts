import { describe, expect, it, vi } from 'vitest';
import {
  decodeName,
  downloadMapFile,
  mapFileModifiedAt,
  mapFileUrl,
  parseAllies,
  parsePlayers,
  parseVillages,
} from './map-files';

describe('parsing the map files', () => {
  it('reads villages, decoding their names', () => {
    const text = [
      '1,Wioska+Tryjan,491,503,849301990,226,0',
      '2,Wioska+barbarzy%C5%84ska,520,493,0,40,0',
      '',
    ].join('\n');

    expect(parseVillages(text)).toEqual([
      { id: 1, name: 'Wioska Tryjan', x: 491, y: 503, playerId: 849301990, points: 226 },
      { id: 2, name: 'Wioska barbarzyńska', x: 520, y: 493, playerId: 0, points: 40 },
    ]);
  });

  it('reads players and tribes', () => {
    expect(parsePlayers('2999,joncek+x+majkel,0,1,125,2369\n')).toEqual([
      { id: 2999, name: 'joncek x majkel', allyId: 0, villages: 1, points: 125, rank: 2369 },
    ]);
    expect(parseAllies('9,Synowie+Chaosu,SCH,37,37,7948,7948,28\r\n')).toEqual([
      {
        id: 9,
        name: 'Synowie Chaosu',
        tag: 'SCH',
        members: 37,
        villages: 37,
        points: 7948,
        rank: 28,
      },
    ]);
  });

  it('skips lines that are cut short or not data, as a half-written file would have', () => {
    const text = '1,A,491,503,0,26,0\n<html>Not found</html>\n2,B,492\n';

    expect(parseVillages(text).map((village) => village.id)).toEqual([1]);
  });

  it('keeps a name with a stray percent sign rather than failing', () => {
    expect(decodeName('100%+farma')).toBe('100% farma');
  });
});

describe('fetching the map files', () => {
  it('builds the address of a file on a world', () => {
    expect(mapFileUrl('https://pl236.plemiona.pl/', 'village')).toBe(
      'https://pl236.plemiona.pl/map/village.txt',
    );
  });

  it('reads when a file was published without downloading it', async () => {
    const fetchFn = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(null, { headers: { 'last-modified': 'Fri, 27 Nov 2026 01:17:22 GMT' } }),
      ),
    );

    const at = await mapFileModifiedAt('https://w/map/village.txt', fetchFn);

    expect(at).toBe(Date.UTC(2026, 10, 27, 1, 17, 22) / 1000);
    expect(fetchFn.mock.calls[0]?.[1]?.method).toBe('HEAD');
  });

  it('downloads a file with its publishing time', async () => {
    const fetchFn = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response('1,A,1,2,0,26,0\n', {
          headers: { 'last-modified': 'Fri, 27 Nov 2026 01:17:22 GMT' },
        }),
      ),
    );

    expect(await downloadMapFile('https://w/map/village.txt', fetchFn)).toEqual({
      text: '1,A,1,2,0,26,0\n',
      modifiedAt: Date.UTC(2026, 10, 27, 1, 17, 22) / 1000,
    });
  });

  it('fails on an error answer instead of reading an error page as data', async () => {
    const fetchFn = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response('busy', { status: 503 })),
    );

    await expect(downloadMapFile('https://w/map/village.txt', fetchFn)).rejects.toThrow('503');
  });
});
