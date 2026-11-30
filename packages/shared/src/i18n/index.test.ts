import { describe, expect, it } from 'vitest';
import pl from './locales/pl.json';
import {
  createTranslator,
  DEFAULT_LANGUAGE,
  isTranslationKey,
  LANGUAGES,
  languageName,
  message,
  TRANSLATIONS,
  type Messages,
} from './index';

const polish = createTranslator('pl');

describe('createTranslator', () => {
  it('looks texts up by dotted key', () => {
    expect(polish.t('accounts.title')).toBe('Konta');
  });

  it('fills in placeholders', () => {
    expect(polish.t('logs.accountAdded', { username: 'jan' })).toBe('Dodano konto jan.');
  });

  it('leaves placeholders without a value visible rather than guessing', () => {
    expect(polish.t('logs.accountAdded')).toBe('Dodano konto {username}.');
  });

  it.each([
    [1, 'Znaleziono 1 aktywny świat: X.'],
    [2, 'Znaleziono 2 aktywne światy: X.'],
    [4, 'Znaleziono 4 aktywne światy: X.'],
    [5, 'Znaleziono 5 aktywnych światów: X.'],
    [12, 'Znaleziono 12 aktywnych światów: X.'],
    [22, 'Znaleziono 22 aktywne światy: X.'],
  ])('picks the Polish plural form for %i', (count, text) => {
    expect(polish.t('logs.worldsFound', { count, worlds: 'X' })).toBe(text);
  });

  it('formats numbers the Polish way', () => {
    expect(polish.t('logs.worldsFound', { count: 12345, worlds: 'X' })).toBe(
      'Znaleziono 12 345 aktywnych światów: X.',
    );
  });

  it('translates messages that arrive as data, showing unknown keys as they are', () => {
    expect(polish.message(message('steps.waitForLogin'))).toBe('Czekanie na zalogowanie');
    expect(polish.message({ key: 'from.a.newer.version' })).toBe('from.a.newer.version');
    expect(polish.message({ key: 'accounts' })).toBe('accounts');
  });

  it('formats durations, dates and times for the language', () => {
    expect(polish.formatDuration(350.4)).toBe('350 ms');
    expect(polish.formatDuration(1530)).toBe('1,5 s');
    const iso = new Date(2026, 10, 26, 19, 10, 5).toISOString();
    expect(polish.formatTime(iso)).toBe('19:10:05');
    expect(polish.formatDateTime(iso)).toBe('26 lis 2026, 19:10');
  });
});

describe('isTranslationKey', () => {
  it('accepts keys of texts and plural entries only', () => {
    expect(isTranslationKey('accounts.title')).toBe(true);
    expect(isTranslationKey('logs.worldsFound')).toBe(true);
    expect(isTranslationKey('accounts')).toBe(false);
    expect(isTranslationKey('accounts.nope')).toBe(false);
    expect(isTranslationKey('toString')).toBe(false);
  });
});

describe('the translation files', () => {
  it('include the default language', () => {
    expect(LANGUAGES).toContain(DEFAULT_LANGUAGE);
    expect(languageName('pl')).toBe('Polski');
  });

  // Meaningful once there is a second language: each must have every text of pl.json,
  // with the same placeholders, so nothing shows up untranslated or half filled in.
  it.each(LANGUAGES)('%s has every text of pl.json, with the same placeholders', (language) => {
    expect(entries(TRANSLATIONS[language])).toEqual(entries(pl));
  });

  it.each(LANGUAGES)('%s uses the same placeholders in every plural form', (language) => {
    for (const forms of pluralEntries(TRANSLATIONS[language])) {
      for (const form of Object.values(forms)) {
        expect(placeholders(form)).toEqual(placeholders(forms.other));
      }
    }
  });
});

type PluralForms = Record<string, string> & { other: string };

function isPlural(value: unknown): value is PluralForms {
  return typeof (value as { other?: unknown }).other === 'string';
}

/** Every entry of a translation file as `key: placeholders`, sorted by key. */
function entries(messages: Messages, prefix = ''): [string, string[]][] {
  return Object.entries(messages)
    .flatMap(([name, value]: [string, unknown]): [string, string[]][] => {
      const key = `${prefix}${name}`;
      if (typeof value === 'string') return [[key, placeholders(value)]];
      if (isPlural(value)) return [[key, placeholders(value.other)]];
      return entries(value as Messages, `${key}.`);
    })
    .sort(([a], [b]) => a.localeCompare(b));
}

function pluralEntries(node: unknown): PluralForms[] {
  if (typeof node !== 'object' || node === null) return [];
  if (isPlural(node)) return [node];
  return Object.values(node).flatMap(pluralEntries);
}

function placeholders(text: string): string[] {
  return [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1] ?? '').sort();
}
