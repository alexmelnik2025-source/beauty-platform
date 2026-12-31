import { afterEach, expect, it, jest } from '@jest/globals';
import { createElement } from 'react';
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

afterEach(() => {
  jest.clearAllMocks();
  jest.useRealTimers();
});

it('hides the group when every stored button would be blank', () => {
  const recent = parseRecent(JSON.stringify([{ slug: 'gone', name: '\u3164' }, null]));
  expect(
    renderToStaticMarkup(
      createElement(RecentSalons, {
        t: DICTIONARIES.pl,
        recent,
        onOpen: jest.fn(),
        onClear: jest.fn(),
      }),
    ),
  ).toBe('');
  expect(Button).not.toHaveBeenCalled();
});

it('keeps a missing branch distinct from its namesake on retry at 320px and 200% text', () => {
  jest.useFakeTimers();
  const t = DICTIONARIES.uk;
  const name = 'Студія краси та догляду за волоссям';
  const gone = { slug: 'old', name };
  const branch = { slug: 'new', name };
  const recent = parseRecent(JSON.stringify([gone, branch, { slug: ' OLD ', name: 'Duplicate' }]));
  const onOpen = jest.fn().mockImplementationOnce(() => {
    throw new Error('404');
  });
  const html = renderToStaticMarkup(
    createElement(RecentSalons, { t, recent, onOpen, onClear: jest.fn() }),
  );
  expect(html).toContain(`aria-label="${t.catalog.recent}"`);
  expect(html).toContain('gap:4px');
  expect(html).not.toContain('flex-direction:row');
  const calls = jest.mocked(Button).mock.calls;
  expect(calls.map(([button]) => button.a11yLabel ?? button.label)).toEqual([
    `${name}, old`,
    `${name}, new`,
    t.catalog.recentClear,
  ]);
  const retry = calls[0]![0].onPress;
  expect(() => retry()).toThrow('404');
  retry();
  expect(onOpen).toHaveBeenCalledTimes(1);
  jest.advanceTimersByTime(350);
  retry();
  calls[1]![0].onPress();
  expect(onOpen.mock.calls).toEqual([[gone], [gone], [branch]]);
});
