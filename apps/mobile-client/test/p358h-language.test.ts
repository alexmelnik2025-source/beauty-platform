import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { Locale } from '../src/api';
import { DICTIONARIES, fill, LANGUAGE_NAMES, pickLocale } from '../src/i18n';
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
vi.mock('../src/api', () => ({ setRequestLocale: vi.fn() }));

// Simulate an incomplete translation before i18n assembles the dictionaries.
vi.mock('../src/locales/tr', async (importOriginal) => {
  const { tr } = await importOriginal<typeof import('../src/locales/tr')>();
  const partial = { ...tr };
  Reflect.deleteProperty(partial, 'language');
  return { tr: partial };
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it.each(['und-Latn-EN', 'xx_UK', 'x-private-ru'])(
  'ignores supported codes outside the primary language of %s',
  (tag) => {
    expect(pickLocale(tag)).toBe('pl');
  },
);

it('substitutes repeated values literally in one pass and keeps unresolved placeholders', () => {
  expect(fill('{staff} · {time} · {staff} · {day}', { staff: '$& {time}', time: '09:30' })).toBe(
    '$& {time} · 09:30 · $& {time} · {day}',
  );
});

// Known gap: i18n exposes the partial dictionary directly. Remove .fails once it falls back.
it.fails('falls back to English for a missing dictionary key', () => {
  expect(DICTIONARIES.tr.language).toBe(DICTIONARIES.en.language);
});

it('updates the open picker and forgets a confirmed choice after an external round trip', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  const root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 11,
      ownerDocument: new EventTarget(),
    }) as unknown as DocumentFragment,
  );
  const onLocale = vi.fn();
  const render = (locale: Locale) =>
    act(async () => root.render(createElement(LanguageRow, { label: ' ', locale, onLocale })));
  const trigger = () => vi.mocked(Button).mock.lastCall![0];
  const open = () => act(async () => trigger().onPress());
  const choice = (locale: Locale) =>
    vi.mocked(Pressable).mock.calls.findLast(([p]) => p.accessibilityLanguage === locale)![0];
  const chooseEnglish = () => act(async () => choice('en').onPress!({} as never));

  try {
    await render('en');
    await open();
    await chooseEnglish();
    await open();
    await chooseEnglish();
    expect(onLocale).toHaveBeenCalledTimes(1);

    await open();
    await render('uk');
    expect(trigger()).toMatchObject({
      expanded: true,
      a11yLabel: `${DICTIONARIES.uk.language}: UA · ${LANGUAGE_NAMES.uk}`,
    });
    expect(choice('uk').accessibilityState?.selected).toBe(true);
    expect(choice('en').accessibilityState?.selected).toBe(false);

    await render('en');
    expect(trigger().a11yLabel).toBe(`${DICTIONARIES.en.language}: ${LANGUAGE_NAMES.en}`);
    expect(choice('en').accessibilityState?.selected).toBe(true);
    await chooseEnglish();
    expect(onLocale.mock.calls).toEqual([['en'], ['en']]);
  } finally {
    await act(async () => root.unmount());
  }
});
