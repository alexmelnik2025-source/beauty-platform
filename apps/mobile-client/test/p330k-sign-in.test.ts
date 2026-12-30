import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { TextInput } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, ClientApi, type ClientPerson } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { SignInForm } from '../src/screens/SignInScreen';
import { Button, ErrorText } from '../src/ui';

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  useWindowDimensions: () => ({ width: 320, height: 568, fontScale: 2 }),
  StyleSheet: { create: (styles: unknown) => styles },
  Text: () => null,
  TextInput: vi.fn(() => null),
  View: ({ children }: { children: ReactNode }) => children,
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

async function enterCode() {
  await act(async () => {
    button(t.signIn.sendCode).onPress();
    field().onSubmitEditing!({} as never);
  });
  expect(send).toHaveBeenCalledTimes(1);
  expect(field().accessibilityLabel).toBe(t.signIn.code);
  expect(button(t.signIn.resend).disabled).toBe(false);
  await act(async () => field().onChangeText!('012345'));
}

it.each(['resend', 'confirm'] as const)(
  'returns email validation errors to the editable address on %s',
  async (action) => {
    await enterCode();
    const error = new ApiError(400, '', 'VALIDATION_ERROR', [{ path: 'email' }]);
    if (action === 'resend') send.mockRejectedValueOnce(error);
    else verify.mockRejectedValueOnce(error);
    await act(async () => {
      const { onPress } = button(t.signIn[action]);
      onPress();
      onPress();
    });
    expect(send).toHaveBeenCalledTimes(action === 'resend' ? 2 : 1);
    expect(verify).toHaveBeenCalledTimes(action === 'confirm' ? 1 : 0);
    expect(field()).toMatchObject({
      accessibilityLabel: t.signIn.email,
      value: email,
      editable: true,
      accessibilityHint: t.signIn.badEmail,
      'aria-invalid': true,
      'aria-describedby': vi.mocked(ErrorText).mock.lastCall![0].nativeID,
    });
    expect(field().style).toContainEqual({ borderColor: 'red' });
    await act(async () => field().onChangeText!('another@example.test'));
    expect(field().accessibilityHint).toBeUndefined();
    await act(async () => button(t.signIn.sendCode).onPress());
    expect(field().value).toBe('');
    expect(send).toHaveBeenLastCalledWith('another@example.test', 'ru');
  },
);

it('ignores a late verification after leaving during a combined keyboard and button submit', async () => {
  await enterCode();
  let resolve!: (person: ClientPerson) => void;
  verify.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  await act(async () => {
    field().onSubmitEditing!({} as never);
    button(t.signIn.confirm).onPress();
  });
  expect(verify).toHaveBeenCalledExactlyOnceWith(email, '012345', 'ru');
  expect(field().editable).toBe(false);
  expect(button(t.signIn.confirm).busy).toBe(true);
  await act(async () => root.render(null));
  await act(async () => resolve({ id: '1', email, locale: 'ru', receiveVisitSummary: false }));
  expect(onSignedIn).not.toHaveBeenCalled();
});
