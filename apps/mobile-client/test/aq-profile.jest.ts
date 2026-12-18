import { expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { TextInput } from 'react-native';
import { ApiError, ClientApi } from '../src/api';
import { pl } from '../src/locales/pl';
import { SignInForm } from '../src/screens/SignInScreen';
import { ErrorText } from '../src/ui';

jest.mock('react-native', () => ({
  Platform: { OS: 'android' },
  TextInput: jest.fn(() => null),
  Text: () => null,
  View: ({ children }: { children: ReactNode }) => children,
  StyleSheet: { create: (styles: unknown) => styles },
}));
jest.mock('../src/ui', () => ({
  Button: () => null,
  Heading: () => null,
  ErrorText: jest.fn(() => null),
  colors: {},
}));
jest.mock('../src/KeyboardSafe', () => ({
  KeyboardSafe: ({ children }: { children: ReactNode }) => children,
}));

it('links the native error to the code field and blocks keyboard resubmission until edited', async () => {
  const api = new ClientApi('', { get: async () => null, set: async () => {} });
  jest.spyOn(api, 'requestCode').mockResolvedValue({ codeExpiresAt: '' });
  const verify = jest
    .spyOn(api, 'verifyCode')
    .mockRejectedValue(new ApiError(400, '', 'VALIDATION_ERROR', [{ path: 'code' }]));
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
        createElement(SignInForm, {
          api,
          t: pl,
          locale: 'pl',
          initialEmail: 'aq@example.test',
          onSignedIn: jest.fn(),
        }),
      ),
    );
    const field = () => jest.mocked(TextInput).mock.lastCall![0];
    const submit = () =>
      act(async () => {
        field().onSubmitEditing!({} as never);
      });
    await submit();
    await act(async () => field().onChangeText!('123456'));
    await submit();
    expect(field().accessibilityHint).toBe(pl.signIn.badCode);
    const errorId = jest.mocked(ErrorText).mock.lastCall![0].nativeID;
    expect(errorId).toBeTruthy();
    expect(field()).toHaveProperty('aria-describedby', errorId);
    await submit();
    expect(verify).toHaveBeenCalledTimes(1);
    await act(async () => field().onChangeText!('123457'));
    expect(field().accessibilityHint).toBeUndefined();
    await submit();
    expect(verify).toHaveBeenCalledTimes(2);
  } finally {
    await act(async () => root.unmount());
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  }
});
