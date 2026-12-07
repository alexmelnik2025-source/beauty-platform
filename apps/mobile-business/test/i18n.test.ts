import { createElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { DICTIONARIES, fill, LOCALES, pickLocale } from '../src/i18n';

vi.mock('react-native', () => vi.importActual('react-native-web'));

/** Every key path of a dictionary, e.g. "signIn›title" (keys may have dots: "service.updated"). */
const SEP = '›';
function keys(value: unknown, prefix = ''): string[] {
  if (typeof value !== 'object' || value === null) return [prefix];
  return Object.entries(value).flatMap(([k, v]) => keys(v, prefix ? `${prefix}${SEP}${k}` : k));
}

describe('translations', () => {
  it('PL, UA, RU and EN have the same keys and no empty texts', () => {
    const base = keys(DICTIONARIES.pl).sort();
    for (const locale of LOCALES) {
      expect(keys(DICTIONARIES[locale]).sort(), locale).toEqual(base);
      for (const key of base) {
        const text = key
          .split(SEP)
          .reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], DICTIONARIES[locale]);
        expect(String(text).trim(), `${locale}.${key}`).not.toBe('');
      }
    }
  });

  it('the {to} placeholder is in every language', () => {
    for (const locale of LOCALES) {
      expect(DICTIONARIES[locale].signIn.sentEmail).toContain('{to}');
      expect(fill(DICTIONARIES[locale].signIn.sentSms, { to: '+48600100200' })).toContain(
        '+48600100200',
      );
    }
  });

  it('shows UA on the language switcher for a saved Ukrainian preference', async () => {
    const { LanguagePicker } = await import('../src/screens/LanguagePicker');
    const { renderToStaticMarkup } = await vi.importActual<{
      renderToStaticMarkup: (element: ReactElement) => string;
    }>('react-dom/server');
    const locale = pickLocale('uk');
    const markup = renderToStaticMarkup(
      createElement(LanguagePicker, {
        locale,
        t: DICTIONARIES[locale],
        onLocale: () => {},
      }),
    );

    expect(locale).toBe('uk');
    expect(markup).toContain('>UA ▾<');
  });

  it.each(LOCALES)('restores a saved %s selection', (locale) => {
    expect(pickLocale(locale)).toBe(locale);
  });

  it.each(['uk-UA', 'ru_RU', 'en-US', 'be-BY', '', 'de-DE', undefined])(
    'defaults to Polish without a valid saved choice (%s)',
    (value) => expect(pickLocale(value)).toBe('pl'),
  );
});
