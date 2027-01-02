import { afterEach, expect, it, jest } from '@jest/globals';
import { createElement, Fragment, memo, type ReactElement } from 'react';
import { THEMES } from '../src/palette';
import {
  BrandContext,
  colors,
  paletteOf,
  setTheme,
  themedStyles,
  ThemeContext,
  useBranded,
  useColors,
} from '../src/theme';

jest.mock('react-native', () => ({
  Platform: { select: () => ({}) },
  StyleSheet: { create: (styles: unknown) => styles },
}));
const { renderToStaticMarkup } = jest.requireActual<{
  renderToStaticMarkup: (node: ReactElement) => string;
}>('react-dom/server');

const BRAND = '#A72B61';
const sheet = themedStyles(() => ({ button: { backgroundColor: colors.accent } }));
/** What a screen paints in the three ways the app has: branded sheet, useColors, own sheet. */
const Screen = memo(function Screen({ name, own }: { name: string; own?: string | null }) {
  const styles = useBranded(sheet, own);
  const palette = useColors();
  return createElement(
    'p',
    null,
    [name, styles.button.backgroundColor, palette.accent, sheet.button.backgroundColor].join(' '),
  );
});
const salon = (brand: string | null) =>
  createElement(BrandContext.Provider, { value: brand }, createElement(Screen, { name: 'salon' }));
const line = (html: string, name: string) =>
  new RegExp(`<p>${name} (\\S+) (\\S+) (\\S+)</p>`).exec(html)!.slice(1);

afterEach(() => setTheme('Classic'));

it.each(THEMES)('%s: the colour of an open salon does not reach the other tabs', (theme) => {
  setTheme(theme);
  const own = paletteOf(theme).accent;
  const brand = paletteOf(theme, BRAND).accent;
  expect(brand).not.toBe(own);
  // The tabs are mounted next to the salon, before and after it.
  const html = renderToStaticMarkup(
    createElement(
      ThemeContext.Provider,
      { value: theme },
      createElement(Screen, { name: 'home' }),
      salon(BRAND),
      createElement(Screen, { name: 'market' }),
    ),
  );
  expect(line(html, 'salon')).toEqual([brand, brand, own]);
  expect(line(html, 'home')).toEqual([own, own, own]);
  expect(line(html, 'market')).toEqual([own, own, own]);
  expect(colors.accent).toBe(own);
});

it.each([null, '#111111', '#12345', 'red'])('a salon with %j keeps the own theme', (brand) => {
  setTheme('Lagoon');
  const html = renderToStaticMarkup(
    createElement(ThemeContext.Provider, { value: 'Lagoon' }, salon(brand)),
  );
  expect(line(html, 'salon')).toEqual(['#086965', '#086965', '#086965']);
});

it('two salons one after the other each have their own colour', () => {
  const html = renderToStaticMarkup(
    createElement(
      Fragment,
      null,
      salon(BRAND),
      createElement(Screen, { name: 'page', own: '#086965' }),
    ),
  );
  expect(line(html, 'salon')[0]).toBe(BRAND);
  // The screen that holds the provider names the colour itself.
  expect(line(html, 'page')[0]).toBe('#086965');
});
