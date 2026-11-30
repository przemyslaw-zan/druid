import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { fetchWorldConfig, parseWorldConfig, worldStart } from './world-config';

// pl236's public settings as the world served them (November 2026).
const FIXTURES = path.join(import.meta.dirname, '../../test/fixtures/game');
const CONFIG = readFileSync(path.join(FIXTURES, 'get_config.xml'), 'utf8');
const UNITS = readFileSync(path.join(FIXTURES, 'get_unit_info.xml'), 'utf8');

describe('parseWorldConfig', () => {
  it('reads the world’s speeds, its churches, and each unit in the game’s order', () => {
    const config = parseWorldConfig(CONFIG, UNITS);

    expect(config.speed).toBe(1);
    expect(config.unitSpeed).toBe(1);
    expect(config.church).toBe(true);
    expect(config.relics).toBe(true);
    // "Ograniczenie straszaków: 1% punktów wioski".
    expect(config.fakeLimit).toBe(1);
    expect(config.units.map((unit) => unit.id)).toEqual([
      'spear',
      'sword',
      'axe',
      'spy',
      'light',
      'heavy',
      'ram',
      'catapult',
      'knight',
      'snob',
      'militia',
    ]);
    expect(config.units.slice(0, 5)).toEqual([
      { id: 'spear', speed: 18, carry: 25, attack: 10, pop: 1 },
      { id: 'sword', speed: 22, carry: 15, attack: 25, pop: 1 },
      { id: 'axe', speed: 18, carry: 10, attack: 40, pop: 1 },
      { id: 'spy', speed: 9, carry: 0, attack: 0, pop: 2 },
      { id: 'light', speed: 10, carry: 80, attack: 130, pop: 4 },
    ]);
    expect(config.units.find((unit) => unit.id === 'knight')?.pop).toBe(10);
  });

  it('knows the points rule for attacks on players, and when it ends, from the world’s start', () => {
    const settings = readFileSync(path.join(FIXTURES, 'world-settings.html'), 'utf8');

    // "10:1 przez pierwsze 60 dni" from 25 November 2026, 12:00: until 24 January, 12:00 in
    // Poland, as the game said refusing an attack.
    expect(parseWorldConfig(CONFIG, UNITS, settings).attackRatio).toEqual({
      ratio: 10,
      until: '2027-01-24T11:00:00.000Z',
    });
    // Not knowing when the world started, it holds.
    expect(parseWorldConfig(CONFIG, UNITS).attackRatio).toEqual({ ratio: 10, until: null });
    expect(
      parseWorldConfig(CONFIG.replace('<ratio>10</ratio>', '<ratio>0</ratio>'), UNITS).attackRatio,
    ).toBeNull();
  });

  it('knows a world has relics by either setting the game has had', () => {
    const relics = (old: number, current: number) =>
      parseWorldConfig(
        CONFIG.replace('<relics>0</relics>', `<relics>${old}</relics>`).replace(
          '<relics_new>1</relics_new>',
          `<relics_new>${current}</relics_new>`,
        ),
        UNITS,
      ).relics;

    expect(relics(0, 0)).toBe(false);
    expect(relics(1, 0)).toBe(true);
    expect(relics(0, 1)).toBe(true);
  });

  it('refuses settings it can’t read', () => {
    expect(() => parseWorldConfig('<config></config>', UNITS)).toThrow();
  });
});

describe('fetchWorldConfig', () => {
  it('downloads both settings files from the world, and its settings page', async () => {
    const asked: string[] = [];
    const fake: typeof fetch = (input) => {
      const url = new URL(input instanceof Request ? input.url : input);
      asked.push(`${url.host}${url.pathname}${url.search}`);
      return Promise.resolve(
        new Response(url.search.includes('get_unit_info') ? UNITS : CONFIG, { status: 200 }),
      );
    };

    const config = await fetchWorldConfig('https://pl236.plemiona.pl', fake);

    expect(config.units).toHaveLength(11);
    expect(asked.sort()).toEqual([
      'pl236.plemiona.pl/interface.php?func=get_config',
      'pl236.plemiona.pl/interface.php?func=get_unit_info',
      'pl236.plemiona.pl/page/settings',
    ]);
  });

  it('fails on an HTTP error', async () => {
    const fake: typeof fetch = () => Promise.resolve(new Response('', { status: 503 }));

    await expect(fetchWorldConfig('https://pl236.plemiona.pl', fake)).rejects.toThrow(/503/);
  });
});

describe('worldStart', () => {
  it('reads when the world started from its public settings page', () => {
    const settings = readFileSync(path.join(FIXTURES, 'world-settings.html'), 'utf8');

    expect(worldStart(settings)).toEqual({ year: 2026, month: 11, day: 25, hour: 12, minute: 0 });
    expect(
      worldStart('<table class="data-table"><tr><td>Kościół</td></tr></table>'),
    ).toBeUndefined();
  });
});
