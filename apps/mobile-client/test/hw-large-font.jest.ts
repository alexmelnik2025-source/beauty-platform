import { expect, it, jest } from '@jest/globals';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DICTIONARIES } from '../src/i18n';
import { DiscountedTime } from '../src/screens/DiscountedTime';
import { RecentSalons } from '../src/screens/RecentSalons';
import { useLargeText } from '../src/screens/useLargeText';
import { Pressable } from '../src/ui';

jest.mock('../src/screens/useLargeText', () => ({ useLargeText: jest.fn() }));
jest.mock('react-native', () => ({
  View: 'div',
  Text: 'span',
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ width: 430, fontScale: 1 }),
}));
jest.mock('../src/ui', () => ({ colors: {}, Button: () => null, Pressable: jest.fn(() => null) }));

it.each([false, true])(
  'respects browser enlargement when reported fontScale stays at one (large=%s)',
  (large) => {
    jest.mocked(useLargeText).mockReturnValue(large);
    const t = DICTIONARIES.pl;
    const recent = renderToStaticMarkup(
      h(RecentSalons, {
        t,
        recent: [{ slug: 'studio', name: 'Studio' }],
        onOpen: jest.fn(),
        onClear: jest.fn(),
      }),
    );
    expect(recent.includes('flex-direction:row')).toBe(!large);
    renderToStaticMarkup(
      h(DiscountedTime, {
        time: '11:00',
        percent: 20,
        listPrice: '80 zł',
        labels: t.visit,
        disabled: false,
        onPress: jest.fn(),
      }),
    );
    const style = jest.mocked(Pressable).mock.lastCall?.[0].style;
    expect(JSON.stringify(style).includes('"width":"100%"')).toBe(large);
  },
);
