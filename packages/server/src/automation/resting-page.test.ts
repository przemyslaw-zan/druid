import { createTranslator } from '@druid/shared';
import { describe, expect, it } from 'vitest';
import { FAVICON } from './resting-icons';
import { restingPage } from './resting-page';

const i18n = createTranslator('pl');
const PLACES = {
  gameUrl: 'https://pl236.plemiona.pl/game.php?screen=overview',
  appUrl: 'http://127.0.0.1:4000/',
  nextAt: null,
};

describe('restingPage', () => {
  it('marks the tab as Druid’s, with its title and its icon, and says where to play', () => {
    const { title, html } = restingPage(i18n, 'pl', PLACES);

    expect(title).toBe('Druid – nie używaj tej karty');
    expect(html).toContain('<title>Druid – nie używaj tej karty</title>');
    expect(html).toContain(`<link rel="icon" href="${FAVICON}" />`);
    expect(html).toContain('<html lang="pl">');
  });

  it('opens the game, and Druid, in a new tab', () => {
    const { html } = restingPage(i18n, 'pl', PLACES);

    expect(html).toContain(
      '<a href="https://pl236.plemiona.pl/game.php?screen=overview" target="_blank" rel="noopener">Otwórz Plemiona w nowej karcie</a>',
    );
    expect(html).toContain(
      '<a href="http://127.0.0.1:4000/" target="_blank" rel="noopener">Otwórz Druida w nowej karcie</a>',
    );
    expect(restingPage(i18n, 'pl', { ...PLACES, appUrl: undefined }).html).not.toContain(
      'Otwórz Druida',
    );
  });

  it('counts down to the next task in the page, not in its title', () => {
    const nextAt = new Date(Date.now() + 754_500);

    const { title, html } = restingPage(i18n, 'pl', { ...PLACES, nextAt });

    expect(title).toBe('Druid – nie używaj tej karty');
    expect(html).toContain(`data-at="${nextAt.getTime()}"`);
    expect(html).toMatch(/>Następne zadanie o \d{2}:\d{2}:\d{2}, za 0:12:3[34]\.<\/p>/);
    expect(html).toMatch(/data-left="Następne zadanie o \d{2}:\d{2}:\d{2}, za \{left\}\."/);
    expect(html).toContain('data-soon="Następne zadanie zaraz się zacznie."');
    expect(restingPage(i18n, 'pl', PLACES).html).not.toContain('id="next"');
  });

  it('writes its texts as text, never as markup', () => {
    const { html } = restingPage(
      { ...i18n, t: (key) => (key === 'resting.heading' ? '<b>"A & B"</b>' : key) },
      'pl',
      { ...PLACES, appUrl: 'http://x/?a="b"' },
    );

    expect(html).toContain('<h1>&lt;b&gt;"A &amp; B"&lt;/b&gt;</h1>');
    expect(html).toContain('href="http://x/?a=&quot;b&quot;"');
  });
});
