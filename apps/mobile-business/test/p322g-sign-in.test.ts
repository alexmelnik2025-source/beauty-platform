import { createElement, useState, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { ApiError, BusinessApi, type Locale, type LoginCodeSent } from '../src/api';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { FormButton, FormScrollView } from '../src/FormScrollView';
import { SignInScreen } from '../src/screens/SignInScreen';
import { colors } from '../src/ui';

const field = vi.hoisted(() =>
  vi.fn(
    (_props: {
      accessibilityLabel: string;
      accessibilityHint?: string;
      'aria-invalid': boolean;
      'aria-describedby'?: string;
      value: string;
      onChangeText(value: string): void;
      onSubmitEditing(): Promise<void>;
      style: unknown[];
    }) => null,
  ),
);
vi.mock('react-native', async () => ({
  ...(await vi.importActual('react-native-web')),
  TextInput: field,
  useWindowDimensions: () => ({ width: 320, height: 340, fontScale: 2 }),
}));
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return { ...react, useState: vi.fn(react.useState) };
});
vi.mock('../src/FormScrollView', async (original) => {
  const form = await original<typeof import('../src/FormScrollView')>();
  return {
    ...form,
    FormButton: vi.fn(form.FormButton),
    FormScrollView: vi.fn(form.FormScrollView),
  };
});
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

function signIn(locale: Locale = 'pl') {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const request = vi.spyOn(api, 'requestCode');
  const verify = vi.spyOn(api, 'verifyCode');
  const t = DICTIONARIES[locale];
  const onSignedIn = vi.fn();
  // Retain the screen's state across server renders, leaving child hooks intact.
  const state: unknown[] = ['', null, '', null, null];
  function render() {
    state.forEach((value, i) =>
      vi.mocked(useState).mockReturnValueOnce([
        value,
        (next: unknown) => {
          state[i] = next;
        },
      ]),
    );
    vi.mocked(FormButton).mockClear();
    const html = renderToStaticMarkup(
      createElement(SignInScreen, { api, t, locale, onLocale: vi.fn(), onSignedIn }),
    );
    expect(vi.mocked(FormScrollView).mock.lastCall?.[0].keyboardShouldPersistTaps).toBe('handled');
    expect(FormButton).toHaveBeenCalledTimes(1);
    return {
      html,
      input: field.mock.lastCall![0],
      button: vi.mocked(FormButton).mock.lastCall![0],
    };
  }
  return { render, request, verify, t, onSignedIn };
}

const sent: LoginCodeSent = { channel: 'email', codeExpiresAt: '2027-01-01T10:00:00Z' };

it.each(LOCALES)(
  'keeps localized alerts at the rejected field and clears them on edit (%s)',
  async (locale) => {
    const { render, request, verify, t } = signIn(locale);
    function checkError(label: string, message: string) {
      const { input, html } = render();
      expect(input.accessibilityLabel).toBe(label);
      expect(input.accessibilityHint).toBe(message);
      expect(input['aria-invalid']).toBe(true);
      expect(input['aria-describedby']).toBe('signin-error');
      expect(input.style).toContainEqual({ borderColor: colors.danger });
      expect(html).toContain('role="alert"');
      expect(html).toContain('! ' + message);
    }
    render().input.onChangeText('owner@');
    await render().input.onSubmitEditing();
    expect(request).not.toHaveBeenCalled();
    checkError(t.signIn.contact, t.signIn.badContact);
    render().input.onChangeText(' Owner@Example.com ');
    expect(render().html).not.toContain('signin-error');
    request
      .mockRejectedValueOnce(
        new ApiError(400, '', 'VALIDATION_ERROR', [{ path: 'email', message: 'invalid' }]),
      )
      .mockResolvedValueOnce(sent);
    await render().button.onPress();
    checkError(t.signIn.contact, t.signIn.badContact);
    const contact = render();
    expect(contact.button.label).toBe(t.signIn.sendCode);
    await Promise.all([contact.button.onPress(), contact.input.onSubmitEditing()]);
    expect(request).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenLastCalledWith({ email: 'owner@example.com' }, locale);
    render().input.onChangeText('001');
    expect(render().button.disabled).toBe(true);
    await render().input.onSubmitEditing();
    expect(verify).not.toHaveBeenCalled();
    checkError(t.signIn.code, t.signIn.badCode);
    render().input.onChangeText('001-234');
    const code = render();
    expect(code.input['aria-invalid']).toBe(false);
    expect(code.input.style).toContainEqual({ letterSpacing: 0 });
    expect(code.button.label).toBe(t.signIn.confirm);
    verify.mockRejectedValueOnce(new ApiError(410, '', 'CODE_EXPIRED'));
    await Promise.all([code.button.onPress(), code.input.onSubmitEditing()]);
    expect(verify.mock.calls).toEqual([[{ email: 'owner@example.com' }, '001234', locale]]);
    checkError(t.signIn.code, t.signIn.badCode);
    verify.mockRejectedValueOnce(new ApiError(429, '', 'TOO_MANY_ATTEMPTS'));
    await render().button.onPress();
    expect(render().input.accessibilityHint).toBe(t.error.tooMany);
    expect(render().input['aria-invalid']).toBe(false);
  },
);

it.each([null, {}, { channel: 'unknown' }])(
  'allows retry without claiming delivery for %j',
  async (response) => {
    const { render, request, t } = signIn();
    request
      .mockResolvedValueOnce(response as LoginCodeSent)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ ...sent, channel: 'sms' });
    render().input.onChangeText('600 100 200');
    await render().button.onPress();
    const failed = render();
    expect(failed.input.value).toBe('600 100 200');
    expect(failed.input.accessibilityHint).toBe(t.error.generic);
    await failed.button.onPress();
    expect(render().input.accessibilityHint).toBe(t.error.network);
    await render().button.onPress();
    expect(render().input.accessibilityLabel).toBe(t.signIn.code);
    expect(render().input.accessibilityHint).toContain('+48600100200');
  },
);
