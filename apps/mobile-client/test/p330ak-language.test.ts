import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { DICTIONARIES, LANGUAGE_NAMES } from '../src/i18n';
import { LanguageRow } from '../src/LanguageRow';
import { Button, Pressable } from '../src/ui';

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: { children: ReactNode }) => children,
  Text: () => null,
}));
vi.mock('../src/ui', () => ({
  Button: vi.fn(() => null),
  Pressable: vi.fn(() => null),
  colors: {},
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('names the current language on iOS and isolates a late save from a reopened picker', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  const root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 11,
      ownerDocument: new EventTarget(),
    }) as unknown as DocumentFragment,
  );
  let rejectSave!: (error: Error) => void;
  const onLocale = vi.fn(
    () =>
      new Promise<void>((_, reject) => {
        rejectSave = reject;
      }),
  );
  const picker = (key: string) =>
    createElement(LanguageRow, {
      key,
      label: DICTIONARIES.uk.language,
      locale: 'uk',
      onLocale,
    });
  const trigger = () => vi.mocked(Button).mock.lastCall![0];
  try {
    await act(async () => root.render(picker('first')));
    expect(trigger().a11yLabel).toBe(`${DICTIONARIES.uk.language}: UA · ${LANGUAGE_NAMES.uk}`);
    await act(async () => trigger().onPress());
    expect(trigger().expanded).toBe(true);
    const english = vi
      .mocked(Pressable)
      .mock.calls.find(([p]) => p.accessibilityLanguage === 'en')![0];
    const tap = english.onPress as () => void;
    await act(async () => {
      tap();
      tap();
    });
    expect(onLocale).toHaveBeenCalledTimes(1);
    expect(onLocale).toHaveBeenCalledWith('en');
    expect(trigger()).toMatchObject({ expanded: false, disabled: true });
    await act(async () => root.render(picker('reopened')));
    await act(async () => trigger().onPress());
    await act(async () => rejectSave(new TypeError('offline')));
    expect(trigger()).toMatchObject({ expanded: true, disabled: false });
    expect(vi.mocked(Button).mock.calls.some(([p]) => p.label === DICTIONARIES.uk.retry)).toBe(
      false,
    );
  } finally {
    await act(async () => root.unmount());
  }
});
