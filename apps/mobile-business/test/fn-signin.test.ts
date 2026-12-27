import { createElement, useState, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { BusinessApi } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { SignInScreen } from '../src/screens/SignInScreen';
import { Button } from '../src/ui';

const input = vi.hoisted(() => vi.fn((_props: { accessibilityHint?: string }) => null));
vi.mock('react-native', async () => ({
  ...(await vi.importActual('react-native-web')),
  TextInput: input,
}));
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return { ...react, useState: vi.fn(react.useState) };
});
vi.mock('../src/ui', async (original) => {
  const ui = await original<typeof import('../src/ui')>();
  return { ...ui, Button: vi.fn(ui.Button) };
});
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it('ignores a second confirm before rerender and releases the same code for a network retry', async () => {
  const contact = { email: 'fn@example.com' };
  const t = DICTIONARIES.pl;
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const verify = vi.spyOn(api, 'verifyCode');
  let disconnect!: (error: Error) => void;
  verify
    .mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          disconnect = reject;
        }),
    )
    .mockResolvedValueOnce({
      accessToken: 'test-access',
      expiresIn: 900,
      user: { id: 'one', email: contact.email, name: 'Anna', locale: 'pl', emailVerified: true },
    });
  const onSignedIn = vi.fn();
  vi.mocked(useState)
    .mockReturnValueOnce([contact.email, vi.fn()])
    .mockReturnValueOnce([{ contact, channel: 'email' }, vi.fn()])
    .mockReturnValueOnce(['001234', vi.fn()]);
  renderToStaticMarkup(
    createElement(SignInScreen, { api, t, locale: 'pl', onLocale: vi.fn(), onSignedIn }),
  );
  const confirm = vi
    .mocked(Button)
    .mock.calls.find(([props]) => props.label === t.signIn.confirm)![0].onPress;
  const pending = confirm();
  await confirm();
  expect(verify.mock.calls).toEqual([[contact, '001234', 'pl']]);
  disconnect(new Error('offline'));
  await pending;
  expect(onSignedIn).not.toHaveBeenCalled();
  await confirm();
  expect(verify.mock.calls).toEqual([
    [contact, '001234', 'pl'],
    [contact, '001234', 'pl'],
  ]);
  expect(onSignedIn).toHaveBeenCalledTimes(1);
});

function renderCodeStep() {
  const t = DICTIONARIES.ru;
  const contact = { email: 'owner@example.com' };
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const setChallenge = vi.fn();
  vi.mocked(Button).mockClear();
  vi.mocked(useState)
    .mockReturnValueOnce([contact.email, vi.fn()])
    .mockReturnValueOnce([{ contact, channel: 'email' }, setChallenge])
    .mockReturnValueOnce(['', vi.fn()]);
  renderToStaticMarkup(
    createElement(SignInScreen, { api, t, locale: 'ru', onLocale: vi.fn(), onSignedIn: vi.fn() }),
  );
  return { api, t, contact, setChallenge };
}

it('gives the focused code input a native hint with the delivery address', () => {
  const { t, contact } = renderCodeStep();
  expect(input.mock.lastCall?.[0].accessibilityHint).toBe(
    fill(t.signIn.sentEmail, { to: contact.email }),
  );
});

it('keeps the contact while a resend starts before the buttons rerender', async () => {
  const { api, t, setChallenge } = renderCodeStep();
  vi.spyOn(api, 'requestCode').mockRejectedValueOnce(new Error('offline'));
  const press = (label: string) =>
    vi
      .mocked(Button)
      .mock.calls.find(([p]) => p.label === label)![0]
      .onPress();
  const pending = press(t.signIn.sendCode);
  press(t.signIn.otherContact);
  await pending;
  expect(setChallenge).not.toHaveBeenCalled();
  press(t.signIn.otherContact);
  expect(setChallenge).toHaveBeenCalledWith(null);
});
