import { afterEach, expect, it, jest } from '@jest/globals';
import { createElement as h, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Pressable, Text, type GestureResponderEvent } from 'react-native';
import { DICTIONARIES } from '../src/i18n';
import { ProfileCatalogContext, ProfileEmpty } from '../src/screens/ProfileEmpty';

jest.mock('react-native', () => ({
  Platform: { OS: 'web', select: ({ web }: { web: unknown }) => web },
  StyleSheet: { create: (s: unknown) => s },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  Pressable: jest.fn(({ children }: { children: ReactNode }) => children),
  Text: jest.fn(() => null),
}));
afterEach(() => {
  jest.clearAllMocks();
  jest.useRealTimers();
});

it.each(Object.entries(DICTIONARIES))('allows wrapping and a later catalog retry in %s', (_, t) => {
  jest.useFakeTimers();
  const open = jest.fn();
  const message = t.bonuses.empty;
  const action = t.catalog.title;
  renderToStaticMarkup(
    h(ProfileCatalogContext.Provider, { value: open }, h(ProfileEmpty, { message, action })),
  );
  const texts = jest.mocked(Text).mock.calls.map(([props]) => props);
  const status = texts.find((props) => props.role === 'status');
  expect(status).toMatchObject({
    children: message,
    'aria-live': 'polite',
    style: { overflowWrap: 'anywhere', whiteSpace: 'pre-line' },
  });
  const caption = texts.find((props) => props.children === action);
  expect(caption).toBeDefined();
  for (const text of [status, caption]) {
    expect(text?.numberOfLines).toBeUndefined();
    expect(text?.allowFontScaling).not.toBe(false);
    expect(text?.maxFontSizeMultiplier).toBeUndefined();
  }
  const button = jest.mocked(Pressable).mock.lastCall?.[0];
  expect(button).toMatchObject({ accessibilityRole: 'button', accessibilityLabel: action });
  const tap = () => button?.onPress?.({} as GestureResponderEvent);
  tap();
  jest.advanceTimersByTime(100);
  tap();
  expect(open).toHaveBeenCalledTimes(1);
  jest.advanceTimersByTime(500);
  tap();
  expect(open).toHaveBeenCalledTimes(2);
});
