import { act, Children, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Text, TextInput, View } from 'react-native';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError, ClientApi } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { KeyboardSafe } from '../src/KeyboardSafe';
import { SignInForm } from '../src/screens/SignInScreen';
import { Button, ErrorText } from '../src/ui';

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  useWindowDimensions: () => ({ width: 320, height: 568, fontScale: 2 }),
  StyleSheet: { create: (styles: unknown) => styles },
  Text: vi.fn(() => null),
  TextInput: vi.fn(() => null),
  View: vi.fn(({ children }: { children: ReactNode }) => children),
}));
vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));
vi.mock('../src/KeyboardSafe', () => ({
  KeyboardSafe: vi.fn(({ children }: { children: ReactNode }) => children),
}));
vi.mock('../src/LanguageRow', () => ({ LanguageRow: () => null }));
vi.mock('../src/screens/RecentSalons', () => ({ RecentSalons: () => null }));
vi.mock('../src/ui', () => ({
  Button: vi.fn(() => null),
  ErrorText: vi.fn(() => null),
  Heading: () => null,
  colors: { danger: 'red' },
}));

const email = 'a+b@example.test';
const field = () => vi.mocked(TextInput).mock.lastCall![0];
const button = (label: string) =>
  vi.mocked(Button).mock.calls.findLast(([p]) => p.label === label)![0];
const change = (value: string) => act(async () => field().onChangeText!(value));
const submit = () => field().onSubmitEditing!({} as never);
const pressTwice = (label: string) =>
  act(async () => {
    const { onPress } = button(label);
    onPress();
    onPress();
  });

function expectError(message: string, invalid = true) {
  const error = vi.mocked(ErrorText).mock.lastCall![0];
  expect(error.nativeID).toBeTruthy();
  expect(Children.toArray(error.children).join('')).toBe((invalid ? '! ' : '') + message);
  expect(field()).toMatchObject({
    'aria-invalid': invalid,
    'aria-describedby': error.nativeID,
    accessibilityHint: message,
  });
  if (invalid) expect(field().style).toContainEqual({ borderColor: 'red' });
}

function expectKeyboardGroup(label: string) {
  const group = vi.mocked(KeyboardSafe).mock.lastCall![0];
  expect(group.embedded).toBe(true);
  expect(Children.toArray(group.children)).toMatchObject([
    { props: { accessibilityLabel: field().accessibilityLabel } },
    { type: Button, props: { label } },
  ]);
}

let root: Root;
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const locales = ['pl', 'en', 'uk', 'ru'] as const;
async function render(locale: (typeof locales)[number]) {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as HTMLElement,
  );
  const api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
  const send = vi.spyOn(api, 'requestCode').mockImplementation(async () => ({
    codeExpiresAt: new Date(Date.now() + 5000).toISOString(),
  }));
  const verify = vi
    .spyOn(api, 'verifyCode')
    .mockRejectedValue(new ApiError(400, '', 'INVALID_CODE'));
  const onSignedIn = vi.fn();
  const t = DICTIONARIES[locale];
  await act(async () => root.render(createElement(SignInForm, { api, t, locale, onSignedIn })));
  return { t, send, verify, onSignedIn };
}

it.each(locales)(
  '%s: validates both fields and keeps each action with its input at 200%',
  async (locale) => {
    const { t, send, verify } = await render(locale);
    const s = t.signIn;
    for (const key of Object.keys(DICTIONARIES.pl.signIn) as (keyof typeof s)[])
      expect(s[key]).toMatch(/\S/);
    expect(field().accessibilityLabel).toBe(s.email);
    expectKeyboardGroup(s.sendCode);
    expect(button(s.sendCode).disabled).toBe(true);
    for (const value of [
      '',
      '  ',
      'a@',
      'a'.repeat(250) + '@ex.pl',
      'a..b@example.test',
      'a@ex..test',
      '.a@ex.test',
      'a.@ex.test',
      'a@.ex.test',
    ]) {
      await change(value);
      await act(async () => {
        submit();
      });
      expect(send).not.toHaveBeenCalled();
      expectError(s.badEmail);
    }
    await change('  ' + email.toUpperCase() + ' ');
    expect(field().accessibilityHint).toBeUndefined();
    await pressTwice(s.sendCode);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(email, locale);
    expect(vi.mocked(Text).mock.calls.map(([p]) => p.children)).toContain(fill(s.sent, { email }));
    expect(field().accessibilityLabel).toBe(s.code);
    expectKeyboardGroup(s.confirm);
    expect(field().style).toContainEqual(
      expect.arrayContaining([{ letterSpacing: 0, paddingHorizontal: 4 }]),
    );
    expect(
      vi
        .mocked(View)
        .mock.calls.some(
          ([p]) =>
            Array.isArray(p.style) && p.style.some((style) => style?.flexDirection === 'column'),
        ),
    ).toBe(true);
    for (const value of ['', '0a1-2']) {
      await change(value);
      expect(button(s.confirm).disabled).toBe(true);
      await act(async () => {
        submit();
      });
      expectError(s.badCode);
      expect(verify).not.toHaveBeenCalled();
    }
    await change('012-345');
    expect(button(s.confirm).disabled).toBe(false);
    await pressTwice(s.confirm);
    expectError(s.badCode);
    expect(button(s.confirm).disabled).toBe(true);
    await act(async () => {
      submit();
    });
    expect(verify).toHaveBeenCalledTimes(1);
    expect(verify).toHaveBeenCalledWith(email, '012345', locale);
  },
);

it('waits for expiry, preserves the code on a dropped resend and resets it after retry', async () => {
  const { t, send } = await render('uk');
  await change(email);
  await pressTwice(t.signIn.sendCode);
  await change('012345');
  const resend = t.signIn.resend;
  expect(button(resend).disabled).toBe(true);
  await pressTwice(resend);
  expect(send).toHaveBeenCalledTimes(1);
  await act(async () => {
    vi.advanceTimersByTime(5000);
  });
  expect(button(resend).disabled).toBe(false);
  send.mockRejectedValueOnce(new TypeError());
  await pressTwice(resend);
  expect(send).toHaveBeenCalledTimes(2);
  expectError(t.error.network, false);
  expect(field().value).toBe('012345');
  await pressTwice(t.retry);
  expect(send).toHaveBeenCalledTimes(3);
  expect(send).toHaveBeenLastCalledWith(email, 'uk');
  expect(field().value).toBe('');
  expect(field().accessibilityHint).toBeUndefined();
  expect(button(resend).disabled).toBe(true);
});

it('retries verification once without sending another email', async () => {
  const { t, send, verify, onSignedIn } = await render('ru');
  const person = { id: '1', email, locale: 'ru' as const, receiveVisitSummary: false };
  verify.mockRejectedValueOnce(new TypeError()).mockResolvedValueOnce(person);
  await change(email);
  await pressTwice(t.signIn.sendCode);
  await change('012345');
  await pressTwice(t.signIn.confirm);
  expectError(t.error.network, false);
  await pressTwice(t.retry);
  expect(send).toHaveBeenCalledTimes(1);
  expect(verify.mock.calls).toEqual(Array(2).fill([email, '012345', 'ru']));
  expect(onSignedIn).toHaveBeenCalledExactlyOnceWith(person);
});
