import { afterEach, expect, it, jest } from '@jest/globals';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DICTIONARIES } from '../src/i18n';
import { RecentSalons } from '../src/screens/RecentSalons';
import { ProfileCatalogContext, ProfileEmpty } from '../src/screens/ProfileEmpty';
import { Button } from '../src/ui';

jest.mock('react-native', () => ({
  View: 'div',
  Text: 'span',
  Platform: { OS: 'web' },
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
jest.mock('../src/ui', () => ({ colors: {}, Button: jest.fn(() => null) }));
const t = DICTIONARIES.ru;
const buttons = jest.mocked(Button);
const recent = [
  { slug: 'studio-east', name: 'Studio' },
  { slug: 'studio-west', name: 'Studio' },
];

afterEach(() => {
  buttons.mockClear();
  jest.useRealTimers();
});

it('distinguishes namesakes for screen readers without changing visible names at 320px and 200%', () => {
  const onOpen = jest.fn();
  const html = renderToStaticMarkup(h(RecentSalons, { t, recent, onOpen, onClear: jest.fn() }));
  expect(html).not.toContain('flex-direction:row');
  recent.forEach((salon, i) => {
    const button = buttons.mock.calls[i]![0];
    expect(button.label).toBe(salon.name);
    expect(button.a11yLabel).toContain(salon.slug);
    button.onPress();
    expect(onOpen).toHaveBeenLastCalledWith(salon);
  });
});

it.each(['open', 'clear', 'catalog'])(
  'ignores double taps on %s and accepts a later retry',
  (action) => {
    jest.useFakeTimers();
    const run = jest.fn();
    renderToStaticMarkup(
      action === 'catalog'
        ? h(
            ProfileCatalogContext.Provider,
            { value: run },
            h(ProfileEmpty, { message: t.favorites.empty, action: t.catalog.title }),
          )
        : h(RecentSalons, { t, recent, onOpen: run, onClear: run }),
    );
    const { onPress } = buttons.mock.calls[action === 'clear' ? recent.length : 0]![0];
    onPress();
    jest.advanceTimersByTime(100);
    onPress();
    expect(run).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(500);
    onPress();
    expect(run).toHaveBeenCalledTimes(2);
  },
);
