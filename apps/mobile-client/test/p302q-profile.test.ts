import { act, createElement, type ReactNode } from 'react';
import { Text } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientApi, type Locale } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { LanguageRow } from '../src/LanguageRow';
import { BirthdayRow } from '../src/screens/BirthdayRow';
import { birthdayWords } from '../src/screens/birthdayWords';
import { Button, ErrorText, FieldInput, Pressable } from '../src/ui';

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  StyleSheet: { create: (styles: unknown) => styles },
  Text: vi.fn(() => null),
  View: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../src/ui', () => ({
  Card: ({ children }: { children: ReactNode }) => children,
  Pressable: vi.fn(() => null),
  FieldInput: vi.fn(() => null),
  Button: vi.fn(() => null),
  ErrorText: vi.fn(() => null),
  colors: {},
}));
// The leaf controls render no DOM. React still owns effects, updates and unmounting.
const { createRoot } = await vi.importActual<{
  createRoot(container: unknown): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
function createTestRoot() {
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  return createRoot(
    Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument }),
  );
}
let root: ReturnType<typeof createTestRoot>;
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
  root = createTestRoot();
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

async function birthday(id: string) {
  const api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
  const person = {
    id,
    receiveVisitSummary: true,
    birthday: '01-31',
    email: 'a@example.test',
    locale: 'pl' as const,
  };
  const write = vi.spyOn(api, 'setBirthday').mockResolvedValue(person);
  const render = (locale: Locale) =>
    act(async () =>
      root.render(createElement(BirthdayRow, { api, person, locale, t: DICTIONARIES[locale] })),
    );
  await render('pl');
  await act(async () => vi.mocked(Pressable).mock.lastCall![0].onPress!({} as never));
  return { write, render };
}
function button(label: string) {
  return vi.mocked(Button).mock.calls.findLast(([p]) => p.label === label)![0].onPress;
}
const words = birthdayWords.pl;
it.each([words.save, words.remove])(
  'submits %s only once for two immediate taps',
  async (label) => {
    const { write } = await birthday(label);
    const press = button(label);
    await act(async () => {
      press();
      press();
    });
    expect(write).toHaveBeenCalledTimes(1);
  },
);

it('clears the invalid day when changing February to March makes the 31st valid', async () => {
  const { write } = await birthday('month');
  const month = () => vi.mocked(FieldInput).mock.lastCall![0];
  const day = () => vi.mocked(FieldInput).mock.calls.at(-2)![0];
  await act(async () => month().onChangeText!('2'));
  await act(async () => button(words.save)());
  expect(day().error).toBe(words.badDay);
  await act(async () => month().onChangeText!('3'));
  expect(day().error).toBeUndefined();
  expect(write).not.toHaveBeenCalled();
});

it('translates birthday confirmation when switching languages', async () => {
  const { render } = await birthday('success');
  await act(async () => button(words.save)());
  await render('en');
  expect(vi.mocked(Text).mock.lastCall![0].children).toBe(birthdayWords.en.saved);
});

it('translates a failed birthday save when switching languages and allows retry', async () => {
  const { write, render } = await birthday('failure');
  write.mockRejectedValueOnce(new TypeError('offline'));
  await act(async () => button(words.save)());
  await render('en');
  expect(vi.mocked(ErrorText).mock.lastCall![0].children).toBe(DICTIONARIES.en.error.network);
  await act(async () => button(birthdayWords.en.save)());
  expect(write).toHaveBeenCalledTimes(2);
});

it('announces the current language on the collapsed sign-in picker', async () => {
  await act(async () =>
    root.render(
      createElement(LanguageRow, {
        locale: 'uk',
        label: DICTIONARIES.uk.language,
        onLocale: vi.fn(),
      }),
    ),
  );
  expect(vi.mocked(Button).mock.lastCall![0].a11yLabel).toContain('Українська');
});

it('uses the displayed language for a failed language save after another picker changes it', async () => {
  const onLocale = vi.fn().mockRejectedValue(new TypeError('offline'));
  const render = (locale: Locale) =>
    act(async () =>
      root.render(
        createElement(LanguageRow, { locale, label: DICTIONARIES[locale].language, onLocale }),
      ),
    );
  await render('pl');
  await act(async () => button('PL ▾')());
  const english = vi
    .mocked(Pressable)
    .mock.calls.find(([p]) => p.accessibilityLabel === 'English')![0];
  await act(async () => english.onPress!({} as never));
  await render('en');
  expect(vi.mocked(ErrorText).mock.lastCall![0].children).toBe(DICTIONARIES.en.error.network);
  await render('uk');
  expect(vi.mocked(ErrorText).mock.lastCall![0].children).toBe(DICTIONARIES.uk.error.network);
});
