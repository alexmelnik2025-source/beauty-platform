import { expect, it, jest } from '@jest/globals';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DICTIONARIES } from '../src/i18n';
import { DiscountedTime } from '../src/screens/DiscountedTime';
import { RecentSalons } from '../src/screens/RecentSalons';
import { Button, Pressable } from '../src/ui';

jest.mock('react-native', () => ({
  View: 'div',
  Text: 'span',
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ width: 390, fontScale: 1.3 }),
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Button: jest.fn(() => null),
  Pressable: jest.fn(() => null),
}));

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'keeps recent actions distinct and hides an empty list (%s)',
  (locale) => {
    const t = DICTIONARIES[locale];
    const props = { t, onOpen: jest.fn(), onClear: jest.fn() };
    const salon = { slug: 'ax', name: 'A' };
    const buttons = jest.mocked(Button).mockClear();
    expect(renderToStaticMarkup(createElement(RecentSalons, { ...props, recent: [] }))).toBe('');
    expect(buttons).not.toHaveBeenCalled();
    renderToStaticMarkup(createElement(RecentSalons, { ...props, recent: [salon] }));
    expect(buttons.mock.calls.map(([p]) => p.label)).toEqual([salon.name, t.catalog.recentClear]);
    buttons.mock.calls[0]![0].onPress();
    expect(props.onOpen).toHaveBeenCalledWith(salon);
    expect(props.onClear).not.toHaveBeenCalled();
    buttons.mock.calls[1]![0].onPress();
    expect(props.onClear).toHaveBeenCalledTimes(1);
  },
);

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'announces a disabled discount without inventing a list price (%s)',
  (locale) => {
    const labels = DICTIONARIES[locale].visit;
    renderToStaticMarkup(
      createElement(DiscountedTime, {
        labels,
        time: '11:00',
        percent: 15,
        disabled: true,
        onPress: jest.fn(),
      }),
    );
    expect(jest.mocked(Pressable).mock.lastCall?.[0]).toMatchObject({
      accessibilityRole: 'button',
      accessibilityLabel: `11:00 · ${labels.discount} −15%`,
      disabled: true,
      accessibilityState: { disabled: true },
      style: { minHeight: 44, minWidth: 44 },
    });
  },
);
