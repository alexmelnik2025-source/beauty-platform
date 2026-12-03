import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { LanguageRow, needsLanguageSave } from '../src/LanguageRow';
import { QrView } from '../src/QrView';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it.each(LOCALES)('shows the selected language code for %s', (locale) => {
  const code = locale === 'uk' ? 'UA' : locale.toUpperCase();
  const markup = render(
    createElement(LanguageRow, { label: 'Language', locale, onLocale: vi.fn() }),
  );
  expect(markup).toContain(code + ' ▾');
});

it('allows a retry after an optimistic language change and skips a confirmed selection', () => {
  expect(needsLanguageSave('uk', 'pl', 'pl')).toBe(true);
  expect(needsLanguageSave('uk', 'uk', null)).toBe(true);
  expect(needsLanguageSave('uk', 'uk', 'uk')).toBe(false);
  expect(needsLanguageSave('uk', 'pl', 'uk')).toBe(true);
});

it('renders a scannable link again after an empty or oversized payload', () => {
  const graphic = (text: string) =>
    render(createElement(QrView, { text, label: DICTIONARIES.pl.salon.qrAlt }));
  const good = graphic('beauty-client://b/studio');
  expect(good).toContain('<path');
  expect(graphic('')).toBe('');
  expect(graphic(' ')).toBe('');
  expect(graphic('x'.repeat(100_000))).toBe('');
  expect(graphic('ł'.repeat(1166))).toBe('');
  expect(graphic('beauty-client://b/studio')).toBe(good);
});
