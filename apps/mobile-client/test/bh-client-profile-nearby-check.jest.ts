import { expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Switch } from 'react-native';
import { ClientApi } from '../src/api';
import { pl } from '../src/locales/pl';
import { ProfileSettings } from '../src/screens/ProfileSettings';
import { profileWords } from '../src/screens/profile/words';
import { Button } from '../src/ui';

jest.mock('react-native', () => ({
  Platform: { OS: 'android' },
  Text: () => null,
  Switch: jest.fn(() => null),
  View: ({ children }: { children: ReactNode }) => children,
  StyleSheet: { create: (styles: unknown) => styles },
}));
jest.mock('../src/ui', () => ({
  Pressable: ({ children }: { children: ReactNode }) => children,
  Button: jest.fn(() => null),
  ErrorText: () => null,
  colors: {},
}));
jest.mock('../src/screens/profile/ProfileIcon', () => ({ ProfileIcon: () => null }));
jest.mock('../src/LanguageRow', () => ({ LanguageRow: () => null }));
jest.mock('../src/myData', () => ({ saveMyData: jest.fn() }));

it('ignores a second tap, rolls back a stalled summary save and ignores its late failure after retry', async () => {
  const api = new ClientApi('', { get: async () => null, set: async () => {} });
  const person = {
    id: 'bh',
    email: 'bh@example.test',
    locale: 'pl' as const,
    receiveVisitSummary: true,
  };
  jest.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
  jest.spyOn(api, 'me').mockResolvedValue(person);
  let rejectLate!: (reason: Error) => void;
  const save = jest
    .spyOn(api, 'setReceiveVisitSummary')
    .mockReturnValueOnce(
      new Promise((_, reject) => {
        rejectLate = reject;
      }),
    )
    .mockResolvedValue({ ...person, receiveVisitSummary: false });
  jest.useFakeTimers();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: {} });
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  const root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as Element,
  );
  try {
    await act(async () =>
      root.render(
        createElement(ProfileSettings, {
          api,
          t: pl,
          locale: 'pl',
          onLocale: () => {},
          onAppearance: () => {},
          onDeleteAccount: () => {},
          onSessionEnded: jest.fn(),
          onSignOut: async () => {},
          busy: new Set<string>(),
          runAction: async () => {},
        }),
      ),
    );
    const toggle = () => jest.mocked(Switch).mock.lastCall![0];
    expect(toggle().accessibilityRole).toBe('switch');
    expect(toggle().accessibilityLabel).toBe('Podsumowanie wizyty e-mailem');
    await act(async () => {
      toggle().onValueChange!(false);
      toggle().onValueChange!(false);
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect(toggle().disabled).toBe(true);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(30000);
    });
    expect(toggle().value).toBe(true);
    expect(toggle().accessibilityHint).toBe(pl.error.network);
    const retry = jest
      .mocked(Button)
      .mock.calls.find(([props]) => props.a11yLabel === pl.retry + ': ' + profileWords.pl.summary);
    await act(async () => {
      retry![0].onPress();
    });
    await act(async () => rejectLate(new TypeError('offline')));
    expect(save.mock.calls).toEqual([[false], [false]]);
    expect(toggle().value).toBe(false);
    expect(toggle().disabled).toBe(false);
    expect(toggle().accessibilityHint).toBeUndefined();
  } finally {
    await act(async () => root.unmount());
    jest.useRealTimers();
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  }
});
