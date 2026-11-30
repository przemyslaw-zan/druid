// Translations for everything a user reads: the UI, messages the server sends to it, and
// the console window. Each language is one JSON file in ./locales. Keep this module free of
// other dependencies: the tiny launcher embedded in Druid.exe bundles it.
import pl from './locales/pl.json';

/** The shape of a translation file. pl.json is the reference; every language has its keys. */
export type Messages = typeof pl;

/**
 * Every language the UI can be shown in. To add one, create locales/<code>.json with the
 * same keys as pl.json and list it here; the language switcher in the settings appears
 * once there are at least two.
 */
export const TRANSLATIONS = { pl } satisfies Record<string, Messages>;

export type Language = keyof typeof TRANSLATIONS;
export const LANGUAGES = Object.keys(TRANSLATIONS) as [Language, ...Language[]];
export const DEFAULT_LANGUAGE: Language = 'pl';

/**
 * An entry that depends on a number: one text per plural category of the language
 * (Polish uses one, few, many and other), chosen by the `count` parameter.
 * Because of this, no other entry may be named "other".
 */
type PluralForms = Partial<Record<Intl.LDMLPluralRule, string>> & { other: string };

type Leaves<T, Prefix extends string = ''> = {
  [K in keyof T & string]: T[K] extends string | PluralForms
    ? `${Prefix}${K}`
    : Leaves<T[K], `${Prefix}${K}.`>;
}[keyof T & string];

/** A dotted path to one text, e.g. `'accounts.title'`. */
export type TranslationKey = Leaves<Messages>;

export type TranslationParams = Readonly<Record<string, string | number>>;

/**
 * A text to show the user, as a key and parameters rather than finished words, so it can
 * travel from the server and be stored, then be shown in whatever language the UI uses.
 */
export interface Message {
  key: string;
  params?: TranslationParams;
}

/** Builds a {@link Message}, checking at compile time that the key exists. */
export function message(key: TranslationKey, params?: TranslationParams): Message {
  return params === undefined ? { key } : { key, params };
}

/** Marks a string as a translation key (for Zod error messages, which must be plain strings). */
export function translationKey(key: TranslationKey): TranslationKey {
  return key;
}

export function isTranslationKey(key: string): key is TranslationKey {
  const entry = lookup(TRANSLATIONS[DEFAULT_LANGUAGE], key);
  return typeof entry === 'string' || isPluralForms(entry);
}

export function languageName(language: Language): string {
  return TRANSLATIONS[language].language.name;
}

export interface Translator {
  readonly language: Language;
  /** The text for `key` with `{name}` placeholders filled in from `params`. */
  readonly t: (key: TranslationKey, params?: TranslationParams) => string;
  /** The text for a message that arrived as data. An unknown key is shown as it is. */
  readonly message: (message: Message) => string;
  /** Date and time, e.g. "26 lis 2026, 19:10". */
  readonly formatDateTime: (iso: string) => string;
  /** Time of day with seconds, e.g. "19:10:05". */
  readonly formatTime: (iso: string) => string;
  /** A short duration, e.g. "350 ms" or "1,5 s". */
  readonly formatDuration: (ms: number) => string;
  /** A number as the language writes it, e.g. "12 345". */
  readonly formatNumber: (value: number) => string;
}

export function createTranslator(language: Language): Translator {
  const messages = TRANSLATIONS[language];
  const plurals = new Intl.PluralRules(language);
  const numbers = new Intl.NumberFormat(language);
  const dateTime = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' });
  const time = new Intl.DateTimeFormat(language, { timeStyle: 'medium' });
  const milliseconds = new Intl.NumberFormat(language, {
    style: 'unit',
    unit: 'millisecond',
    unitDisplay: 'narrow',
    maximumFractionDigits: 0,
  });
  const seconds = new Intl.NumberFormat(language, {
    style: 'unit',
    unit: 'second',
    unitDisplay: 'narrow',
    maximumFractionDigits: 1,
  });

  const fill = (template: string, params: TranslationParams = {}) =>
    template.replace(/\{(\w+)\}/g, (placeholder, name: string) => {
      const value = params[name];
      if (value === undefined) return placeholder;
      return typeof value === 'number' ? numbers.format(value) : value;
    });

  const translate = (key: string, params?: TranslationParams): string | undefined => {
    const entry = lookup(messages, key);
    if (typeof entry === 'string') return fill(entry, params);
    if (!isPluralForms(entry)) return undefined;
    const count = params?.count;
    const form = typeof count === 'number' ? entry[plurals.select(count)] : undefined;
    return fill(form ?? entry.other, params);
  };

  return {
    language,
    t: (key, params) => translate(key, params) ?? key,
    message: ({ key, params }) => translate(key, params) ?? key,
    formatDateTime: (iso) => dateTime.format(new Date(iso)),
    formatTime: (iso) => time.format(new Date(iso)),
    formatDuration: (ms) =>
      ms < 1000 ? milliseconds.format(Math.round(ms)) : seconds.format(ms / 1000),
    formatNumber: (value) => numbers.format(value),
  };
}

function lookup(messages: Messages, key: string): unknown {
  let node: unknown = messages;
  for (const part of key.split('.')) {
    if (typeof node !== 'object' || node === null || !Object.hasOwn(node, part)) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return node;
}

function isPluralForms(value: unknown): value is PluralForms {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { other?: unknown }).other === 'string'
  );
}
