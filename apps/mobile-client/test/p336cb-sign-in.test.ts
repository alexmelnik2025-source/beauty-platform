import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { TextInput, View } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientApi, type ClientPerson } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { SignInForm } from '../src/screens/SignInScreen';
import { Button, ErrorText } from '../src/ui';

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  useWindowDimensions: () => ({ width: 320, height: 568, fontScale: 2 }),
  StyleSheet: { create: (styles: unknown) => styles },
  Text: () => null,
  TextInput: vi.fn(() => null),
  View: vi.fn(({ children }: { children: ReactNode }) => children),
}));
vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));
vi.mock('../src/KeyboardSafe', () => ({
  KeyboardSafe: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../src/LanguageRow', () => ({ LanguageRow: () => null }));
vi.mock('../src/screens/RecentSalons', () => ({ RecentSalons: () => null }));
vi.mock('../src/ui', () => ({
  Button: vi.fn(() => null),
  ErrorText: vi.fn(() => null),
  Heading: () => null,
  colors: { danger: 'red' },
}));

const email = 'alex@example.test';
const t = DICTIONARIES.ru;
const field = () => vi.mocked(TextInput).mock.lastCall![0];
const button = (label: string) =>
  vi.mocked(Button).mock.calls.findLast(([p]) => p.label === label)![0];
const api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
const send = vi.spyOn(api, 'requestCode');
const verify = vi.spyOn(api, 'verifyCode');
const onSignedIn = vi.fn();
let root: Root;

beforeEach(async () => {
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
  send.mockResolvedValue({} as Awaited<ReturnType<ClientApi['requestCode']>>);
  await act(async () =>
    root.render(
      createElement(SignInForm, {
        api,
        t,
        locale: 'ru',
        initialEmail: email,
        onSignedIn,
      }),
    ),
  );
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const change = (value: string) => act(async () => field().onChangeText!(value));
const submitTwice = (label: string) =>
  act(async () => {
    button(label).onPress();
    field().onSubmitEditing!({} as never);
  });
function expectIssue(message: string, invalid: boolean) {
  const error = vi.mocked(ErrorText).mock.lastCall![0];
  expect(error.nativeID).toBeTruthy();
  expect(field()).toMatchObject({
    editable: true,
    accessibilityHint: message,
    'aria-invalid': invalid,
    'aria-describedby': error.nativeID,
  });
}

it.each(['  ', 'a@example.test.', 'a@-example.test', 'a@sub-.example.test'])(
  'keeps invalid email "%s" at the field without sending',
  async (value) => {
    await change(value);
    await submitTwice(t.signIn.sendCode);
    expect(send).not.toHaveBeenCalled();
    expect(field().accessibilityLabel).toBe(t.signIn.email);
    expectIssue(t.signIn.badEmail, true);
    await change(email);
    expect(field().accessibilityHint).toBeUndefined();
  },
);

it('retries a failed send once and ignores its late result after leaving', async () => {
  send.mockRejectedValueOnce(new TypeError());
  await submitTwice(t.signIn.sendCode);
  expect(send).toHaveBeenCalledTimes(1);
  expectIssue(t.error.network, false);
  expect(field().value).toBe(email);
  let finish!: () => void;
  send.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ codeExpiresAt: '' });
      }),
  );
  await submitTwice(t.retry);
  expect(send).toHaveBeenCalledTimes(2);
  expect(field().editable).toBe(false);
  await act(async () => root.render(null));
  vi.mocked(TextInput).mockClear();
  await act(async () => finish());
  expect(TextInput).not.toHaveBeenCalled();
  expect(onSignedIn).not.toHaveBeenCalled();
});

const person: ClientPerson = { id: 'stub', email, locale: 'ru', receiveVisitSummary: false };
it.each([null, {}, { ...person, id: ' ' }, { ...person, email: '' }, { id: person.id, email }])(
  'keeps verification retryable for incomplete profile %j',
  async (response) => {
    await submitTwice(t.signIn.sendCode);
    expect(send).toHaveBeenCalledTimes(1);
    expect(field().accessibilityLabel).toBe(t.signIn.code);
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
    await change('letters');
    await submitTwice(t.signIn.confirm);
    expect(verify).not.toHaveBeenCalled();
    expectIssue(t.signIn.badCode, true);
    // Reuse the field's dummy placeholder only with the stubbed API.
    await change(field().placeholder!);
    verify.mockResolvedValueOnce(response as ClientPerson).mockResolvedValueOnce(person);
    await submitTwice(t.signIn.confirm);
    expect(verify).toHaveBeenCalledTimes(1);
    expect(onSignedIn).not.toHaveBeenCalled();
    expectIssue(t.error.network, false);
    await submitTwice(t.retry);
    expect(verify).toHaveBeenCalledTimes(2);
    expect(onSignedIn).toHaveBeenCalledExactlyOnceWith(person);
  },
);
