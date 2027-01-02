import React, { act, createElement, useImperativeHandle, type ReactNode, type Ref } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, type BusinessApi, type LoginCodeSent } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { SignInScreen } from '../src/screens/SignInScreen';
import type { Button } from '../src/ui';

type Field = {
  ref: Ref<{ focus(): void }>;
  value: string;
  editable: boolean;
  accessibilityLabel: string;
  accessibilityHint?: string;
  'aria-invalid': boolean;
  'aria-describedby'?: string;
  style: unknown[];
  onChangeText(value: string): void;
  onSubmitEditing(): Promise<void>;
};
const focus = vi.fn();
let field: Field;
let submit: Parameters<typeof Button>[0];
const links = new Map<string, typeof submit>();
const text = vi.fn((_props: { nativeID: string; role?: string; children: ReactNode }) => null);

const openURL = vi.hoisted(() => vi.fn());
vi.mock('../src/config', () => ({ WEB_URL: 'https://salon.example.test/' }));
vi.mock('react-native', () => ({
  Linking: { openURL },
  StyleSheet: { create: (styles: object) => styles },
  useWindowDimensions: () => ({ width: 320, height: 480, fontScale: 2 }),
  View: ({ children }: { children: ReactNode }) => children,
  Text: (props: Parameters<typeof text>[0]) => text(props),
  TextInput: (props: Field) => {
    field = props;
    useImperativeHandle(props.ref, () => ({ focus }));
    return null;
  },
}));
vi.mock('../src/FormScrollView', () => {
  const group = ({ children }: { children: ReactNode }) => children;
  return {
    FormScrollView: group,
    FormSection: group,
    FormGroup: group,
    FormButton: (props: typeof submit) => {
      submit = props;
      return null;
    },
  };
});
vi.mock('../src/ui', () => ({
  colors: {},
  Heading: () => null,
  Button: (props: typeof submit) => {
    links.set(props.label, props);
    return null;
  },
}));
vi.mock('../src/screens/LanguagePicker', () => ({ LanguagePicker: () => null }));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
const t = DICTIONARIES.en;
const email = 'salon@example.test';
const sent: LoginCodeSent = { channel: 'email', codeExpiresAt: '2027-01-01T10:00:00Z' };
const requestCode = vi.fn<BusinessApi['requestCode']>();
const verifyCode = vi.fn<BusinessApi['verifyCode']>();
const onSignedIn = vi.fn();

beforeEach(() => {
  vi.resetAllMocks();
  links.clear();
  vi.stubGlobal('React', React);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot({
    nodeType: 11,
    addEventListener() {},
    ownerDocument: { addEventListener() {} },
  });
  act(() =>
    root.render(
      createElement(SignInScreen, {
        api: { requestCode, verifyCode } as unknown as BusinessApi,
        t,
        locale: 'en',
        onLocale: vi.fn(),
        onSignedIn,
      }),
    ),
  );
});

afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

const change = (value: string) => act(() => field.onChangeText(value));
async function openCode() {
  requestCode.mockResolvedValueOnce(sent);
  change(email);
  await act(async () => submit.onPress());
  expect(field.accessibilityLabel).toBe(t.signIn.code);
}

function expectFieldError(message: string) {
  expect(field['aria-invalid']).toBe(true);
  expect(field['aria-describedby']).toBe('signin-error');
  expect(field.accessibilityHint).toBe(message);
  expect(text).toHaveBeenLastCalledWith(
    expect.objectContaining({
      nativeID: 'signin-error',
      role: 'alert',
      children: expect.arrayContaining([message]),
    }),
  );
  expect(focus).toHaveBeenCalledTimes(1);
}

it('returns focus to each empty field on keyboard submit and restores the delivery hint on edit', async () => {
  expect(field.accessibilityLabel).toBe(t.signIn.contact);
  expect(submit.disabled).toBe(true);
  change('   ');
  expect(submit.disabled).toBe(true);
  await act(() => field.onSubmitEditing());
  expect(requestCode).not.toHaveBeenCalled();
  expectFieldError(t.signIn.badContact);

  await openCode();
  expect(field.style).toContainEqual({ letterSpacing: 0 });
  expect(submit.disabled).toBe(true);
  focus.mockClear();
  await act(() => field.onSubmitEditing());
  expect(verifyCode).not.toHaveBeenCalled();
  expectFieldError(t.signIn.badCode);
  change('12');
  expect(submit.disabled).toBe(true);
  expect(field['aria-invalid']).toBe(false);
  expect(field['aria-describedby']).toBe('signin-delivery');
  expect(field.accessibilityHint).toContain(email);
});

it('keeps the code after a network failure and signs in once on a double retry', async () => {
  await openCode();
  change('000-123');
  verifyCode.mockRejectedValueOnce(new Error('offline'));
  await act(async () => submit.onPress());
  expect(field.value).toBe('000123');
  expect(field.accessibilityHint).toBe(t.error.network);
  expect(field['aria-invalid']).toBe(false);
  expect(submit.disabled).toBe(false);
  expect(onSignedIn).not.toHaveBeenCalled();

  let finish!: () => void;
  verifyCode.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () =>
          resolve({
            accessToken: 'test-only',
            expiresIn: 60,
            user: { id: 'test', name: 'Test', email, locale: 'en', emailVerified: true },
          });
      }),
  );
  act(() => {
    void submit.onPress();
    void submit.onPress();
    void field.onSubmitEditing();
  });
  expect(verifyCode).toHaveBeenCalledTimes(2);
  expect(verifyCode).toHaveBeenLastCalledWith({ email }, '000123', 'en');
  expect(submit.busy).toBe(true);
  expect(field.editable).toBe(false);
  expect(links.get(t.signIn.sendCode)?.disabled).toBe(true);
  expect(links.get(t.signIn.otherContact)?.disabled).toBe(true);
  expect(onSignedIn).not.toHaveBeenCalled();
  await act(async () => finish());
  expect(onSignedIn).toHaveBeenCalledTimes(1);
});

it('keeps a rejected code on failed resend and clears it only after successful delivery', async () => {
  await openCode();
  change('000123');
  focus.mockClear();
  verifyCode.mockRejectedValueOnce(new ApiError(410, '', 'CODE_EXPIRED'));
  await act(async () => submit.onPress());
  expectFieldError(t.signIn.badCode);

  requestCode.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(sent);
  const resend = () => links.get(t.signIn.sendCode)!.onPress();
  await act(async () => resend());
  expect(field.value).toBe('000123');
  expect(field.accessibilityHint).toBe(t.error.network);
  expect(links.get(t.signIn.sendCode)?.disabled).toBe(false);
  await act(async () => {
    await Promise.all([resend(), resend()]);
  });
  expect(requestCode).toHaveBeenCalledTimes(3);
  expect(field.value).toBe('');
  expect(field.accessibilityHint).toContain(email);
  expect(submit.disabled).toBe(true);
  expect(onSignedIn).not.toHaveBeenCalled();
});

it('does not focus a code field or sign in after leaving during delivery', async () => {
  let deliver!: () => void;
  requestCode.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        deliver = () => resolve(sent);
      }),
  );
  change(email);
  act(() => {
    void submit.onPress();
    void submit.onPress();
  });
  expect(requestCode).toHaveBeenCalledTimes(1);
  expect(submit.busy).toBe(true);
  act(() => root.render(null));
  await act(async () => deliver());
  expect(focus).not.toHaveBeenCalled();
  expect(verifyCode).not.toHaveBeenCalled();
  expect(onSignedIn).not.toHaveBeenCalled();
});

it('explains conditional delivery and opens registration without passing the email', async () => {
  await openCode();
  expect(field.accessibilityHint).toBe(`If ${email} is registered, you’ll receive a 6-digit code.`);
  const register = links.get('Create an account')!;
  expect(register).toMatchObject({ accessibilityRole: 'link' });
  await act(async () => register.onPress());
  expect(openURL).toHaveBeenCalledWith('https://salon.example.test/en/register');
  expect(requestCode).toHaveBeenCalledTimes(1);
});
