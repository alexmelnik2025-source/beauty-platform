import { afterEach, expect, it, jest } from '@jest/globals';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DICTIONARIES } from '../src/i18n';
import { parseRecent } from '../src/recent';
import { RecentSalons } from '../src/screens/RecentSalons';
import { Button } from '../src/ui';

jest.mock('react-native', () => ({
  View: 'div',
  Text: 'span',
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
jest.mock('../src/ui', () => ({ colors: {}, Button: jest.fn(() => null) }));
const t = DICTIONARIES.ru;
const buttons = jest.mocked(Button);
afterEach(() => {
  buttons.mockClear();
  jest.useRealTimers();
});

it('hides the entire group and clear action if no usable entries remain', () => {
  const recent = parseRecent('[null,{"slug":"gone"}]');
  expect(
    renderToStaticMarkup(h(RecentSalons, { t, recent, onOpen: jest.fn(), onClear: jest.fn() })),
  ).toBe('');
  expect(buttons).not.toHaveBeenCalled();
});

it('labels restored links at 320px and 200% and handles each double tap once', () => {
  jest.useFakeTimers();
  const recent = parseRecent(
    '[{"slug":" EAST ","name":" Studio "},{"slug":"west","name":"Studio"},{"slug":"solo","name":"Solo"}]',
  );
  const onOpen = jest.fn();
  const onClear = jest.fn();
  const html = renderToStaticMarkup(h(RecentSalons, { t, recent, onOpen, onClear }));
  expect(html).toContain(`aria-label="${t.catalog.recent}"`);
  expect(html).not.toContain('flex-direction:row');
  expect(buttons.mock.calls.map(([button]) => button.a11yLabel ?? button.label)).toEqual([
    'Studio, east',
    'Studio, west',
    'Solo',
    t.catalog.recentClear,
  ]);
  for (const index of [1, 3]) {
    const { onPress } = buttons.mock.calls[index]![0];
    onPress();
    onPress();
  }
  expect(onOpen.mock.calls).toEqual([[{ slug: 'west', name: 'Studio' }]]);
  expect(onClear).toHaveBeenCalledTimes(1);
});
