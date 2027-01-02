import React, { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BusinessApi, LoginCodeSent } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { OfflineError } from '../src/network';
import { SignInScreen } from '../src/screens/SignInScreen';
import type { Button } from '../src/ui';

type Action = Parameters<typeof Button>[0];
type Field = {
  accessibilityLabel: string;
  accessibilityHint?: string;
  'aria-describedby'?: string;
  value: string;
  editable: boolean;
  onChangeText(value: string): void;
  onSubmitEditing(): Promise<void>;
};
let field: Field;
let primary: Action;
const links = new Map<string, Action>();
const language = vi.fn((_props: { disabled: boolean }) => null);
const alert = vi.fn();
function group({ children }: { children: ReactNode }) {
  return children;
}

vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  StyleSheet: { create: (styles: object) => styles },
  useWindowDimensions: () => ({ width: 320, height: 480, fontScale: 2 }),
  View: group,
  Text: ({ role, children }: { role?: string; children: ReactNode }) => {
    if (role === 'alert') alert(children);
    return null;
  },
  TextInput: (props: Field) => {
    field = props;
    return null;
  },
}));
vi.mock('../src/FormScrollView', () => ({
  FormScrollView: group,
  FormSection: group,
  FormGroup: group,
  FormButton: (props: Action) => {
    primary = props;
    return null;
  },
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Heading: () => null,
  Button: (props: Action) => {
    links.set(props.label, props);
    return null;
  },
}));
vi.mock('../src/screens/LanguagePicker', () => ({
  LanguagePicker: (props: { disabled: boolean }) => language(props),
}));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
const requestCode = vi.fn<BusinessApi['requestCode']>();
const verifyCode = vi.fn<BusinessApi['verifyCode']>();
const onSignedIn = vi.fn();
const sent: LoginCodeSent = { channel: 'email', codeExpiresAt: '2027-01-01T10:00:00Z' };
const t = DICTIONARIES.uk;
const phone = '600 100 200';
function render(offlineBanner: boolean) {
  act(() =>
    root.render(
      createElement(SignInScreen, {
        api: { requestCode, verifyCode } as unknown as BusinessApi,
        t,
        locale: 'uk',
        offlineBanner,
        onLocale: vi.fn(),
        onSignedIn,
      }),
    ),
  );
}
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
  render(true);
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});
const change = (value: string) => act(() => field.onChangeText(value));

it('announces an offline send only when the banner disappears and retries once by phone', async () => {
  requestCode.mockRejectedValueOnce(new OfflineError()).mockResolvedValueOnce(sent);
  change(phone);
  await act(() => field.onSubmitEditing());
  expect(field.value).toBe(phone);
  expect(field.editable).toBe(true);
  expect(field['aria-describedby']).toBeUndefined();
  expect(alert).not.toHaveBeenCalled();
  render(false);
  expect(alert).toHaveBeenLastCalledWith(expect.arrayContaining([t.error.network]));
  expect(field.accessibilityHint).toBe(t.error.network);
  await act(async () => {
    await Promise.all([primary.onPress(), field.onSubmitEditing()]);
  });
  expect(requestCode).toHaveBeenCalledTimes(2);
  expect(requestCode).toHaveBeenLastCalledWith({ phone: '+48600100200' }, 'uk');
  expect(field.accessibilityLabel).toBe(t.signIn.code);
  expect(field.accessibilityHint).toBe(t.signIn.sentToInviteEmail);
  expect(field['aria-describedby']).toBe('signin-delivery');
});

it('blocks confirmation during resend and discards the old code when changing contact', async () => {
  let finish!: () => void;
  requestCode
    .mockResolvedValueOnce(sent)
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ ...sent, channel: 'sms' });
        }),
    )
    .mockResolvedValueOnce(sent);
  change(phone);
  await act(() => field.onSubmitEditing());
  change('123456');
  act(() => {
    void links.get(t.signIn.sendCode)!.onPress();
    void field.onSubmitEditing();
    void links.get(t.signIn.otherContact)!.onPress();
  });
  expect(field.editable).toBe(false);
  expect(primary.disabled).toBe(true);
  expect(language).toHaveBeenLastCalledWith(expect.objectContaining({ disabled: true }));
  expect(verifyCode).not.toHaveBeenCalled();
  await act(async () => finish());
  expect(field.accessibilityHint).toContain('+48600100200');
  expect(language).toHaveBeenLastCalledWith(expect.objectContaining({ disabled: false }));
  change('654321');
  act(() => {
    void links.get(t.signIn.otherContact)!.onPress();
  });
  expect(field.accessibilityLabel).toBe(t.signIn.contact);
  change('');
  expect(primary.disabled).toBe(true);
  change('other@example.test');
  await act(() => field.onSubmitEditing());
  expect(field.accessibilityHint).toContain('other@example.test');
  expect(field.value).toBe('');
  expect(primary.disabled).toBe(true);
  await act(() => field.onSubmitEditing());
  expect(field.accessibilityHint).toBe(t.signIn.badCode);
  expect(verifyCode).not.toHaveBeenCalled();
  expect(onSignedIn).not.toHaveBeenCalled();
});
