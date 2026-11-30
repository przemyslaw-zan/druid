import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { I18nProvider, useI18n } from './i18n';

function Greeting() {
  const { t } = useI18n();
  return <p>{t('accounts.title')}</p>;
}

describe('I18nProvider', () => {
  it('gives components the texts of its language', () => {
    render(
      <I18nProvider language="pl">
        <Greeting />
      </I18nProvider>,
    );

    expect(screen.getByText('Konta')).toBeInTheDocument();
  });

  it('marks the page with the language, for screen readers and spelling', () => {
    document.documentElement.lang = 'en';

    render(
      <I18nProvider language="pl">
        <Greeting />
      </I18nProvider>,
    );

    expect(document.documentElement.lang).toBe('pl');
  });

  it('falls back to the default language outside a provider', () => {
    render(<Greeting />);

    expect(screen.getByText('Konta')).toBeInTheDocument();
  });
});
