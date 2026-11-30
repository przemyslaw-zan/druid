import { createTranslator, DEFAULT_LANGUAGE, type Language, type Translator } from '@druid/shared';
import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';

const I18nContext = createContext<Translator>(createTranslator(DEFAULT_LANGUAGE));

/**
 * Makes the texts of `language` available to {@link useI18n} and marks the page with it.
 * The tab's title is the app's, with what it is doing (see useTabTitle).
 */
export function I18nProvider({ language, children }: { language: Language; children: ReactNode }) {
  const i18n = useMemo(() => createTranslator(language), [language]);

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  return <I18nContext value={i18n}>{children}</I18nContext>;
}

/** The translator for the current language: `t('key')`, `message(fromServer)`, formatters. */
export function useI18n(): Translator {
  return useContext(I18nContext);
}
