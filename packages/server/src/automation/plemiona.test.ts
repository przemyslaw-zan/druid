// The page-reading helpers. Watching the login is tested with a real browser in
// test/login.test.ts and test/add-account.test.ts.
import { describe, expect, it } from 'vitest';
import { playerFromGreeting, worldId } from './plemiona';

describe('worldId', () => {
  it.each([
    ['/page/play/pl236', 'pl236'],
    ['https://www.plemiona.pl/page/play/plc1?ref=x', 'plc1'],
    ['/page/play/pl238#top', 'pl238'],
  ])('reads the world from %s', (href, id) => {
    expect(worldId(href)).toBe(id);
  });

  it('gives up on links that are not world links', () => {
    expect(worldId('/page/logout')).toBeUndefined();
    expect(worldId('')).toBeUndefined();
  });
});

describe('playerFromGreeting', () => {
  it('reads the player name from the start page greeting', () => {
    expect(playerFromGreeting('Witamy, Gracz_1')).toBe('Gracz_1');
    expect(playerFromGreeting('  Witamy,   Pan Kowalski  ')).toBe('Pan Kowalski');
  });

  it('ignores other headings', () => {
    expect(playerFromGreeting('Logowanie')).toBeUndefined();
    expect(playerFromGreeting('Witamy,')).toBeUndefined();
  });
});
