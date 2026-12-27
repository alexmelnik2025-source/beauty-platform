import { beforeEach, expect, it, jest } from '@jest/globals';
import { createElement as h, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Image, Platform, Pressable, useWindowDimensions } from 'react-native';
import { DICTIONARIES } from '../src/i18n';
import { ProfileCatalogContext, ProfileEmpty } from '../src/screens/ProfileEmpty';
import { LocationArrow } from '../src/screens/home/icons/LocationArrow';
import { useLargeText } from '../src/screens/useLargeText.native';

jest.mock('../src/screens/home/icons/location-arrow.png', () => 1);
jest.mock('react-native', () => ({
  Platform: { OS: 'web', select: ({ web }: { web: unknown }) => web },
  StyleSheet: { create: (styles: unknown) => styles },
  Text: 'span',
  Pressable: jest.fn(({ children }: { children: ReactNode }) => children),
  Image: jest.fn(() => null),
  useWindowDimensions: jest.fn(),
}));

beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(Platform, { OS: 'web' });
});

it.each(Object.entries(DICTIONARIES))(
  'shows localized profile messages and opens the catalog in %s',
  (_, t) => {
    for (const message of [t.favorites.empty, t.bonuses.empty]) {
      const open = jest.fn();
      const empty = h(ProfileEmpty, { message, action: t.catalog.title });
      const status = renderToStaticMarkup(empty);
      expect(status).toContain('role="status"');
      expect(status).toContain('aria-live="polite"');
      expect(status).toContain(message);
      expect(status).not.toContain(t.catalog.title);
      expect(Pressable).not.toHaveBeenCalled();

      const html = renderToStaticMarkup(h(ProfileCatalogContext.Provider, { value: open }, empty));
      expect(html).toContain(status);
      expect(html).toContain(t.catalog.title);
      expect(Pressable).toHaveBeenCalledTimes(1);
      const button = jest.mocked(Pressable).mock.lastCall?.[0];
      expect(button).toMatchObject({
        accessibilityRole: 'button',
        accessibilityLabel: t.catalog.title,
      });
      expect(open).not.toHaveBeenCalled();
      button?.onPress?.({} as import('react-native').GestureResponderEvent);
      expect(open).toHaveBeenCalledTimes(1);
      jest.mocked(Pressable).mockClear();
    }
  },
);

it('hides the colored web arrow from screen readers', () => {
  const html = renderToStaticMarkup(h(LocationArrow, { color: '#123456' }));
  expect(html).toContain('<svg');
  expect(html).toContain('aria-hidden="true"');
  expect(html).toContain('fill="#123456"');
  expect(Image).not.toHaveBeenCalled();
});

it.each(['ios', 'android'])('keeps the tinted arrow decorative on %s', (OS) => {
  Object.assign(Platform, { OS });
  renderToStaticMarkup(h(LocationArrow, { color: '#abcdef' }));
  expect(jest.mocked(Image).mock.lastCall?.[0]).toMatchObject({
    accessible: false,
    'aria-hidden': true,
    source: 1,
    style: { width: 12, height: 12, tintColor: '#abcdef' },
  });
});

it.each([
  [1.49, false],
  [1.5, true],
  [2, true],
] as [number, boolean][])('reports large text at font scale %s', (fontScale, expected) => {
  jest
    .mocked(useWindowDimensions)
    .mockReturnValue({ width: 320, height: 640, scale: 2, fontScale });
  function Probe() {
    return String(useLargeText());
  }
  expect(renderToStaticMarkup(h(Probe))).toBe(String(expected));
});
