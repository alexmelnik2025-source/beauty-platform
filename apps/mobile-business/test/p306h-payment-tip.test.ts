import { TextInput } from 'react-native';
import { createElement, useState, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { DICTIONARIES } from '../src/i18n';
import { PaymentNote } from '../src/screens/PaymentNote';
import { parseTip, tipInput } from '../src/tip';
import { Button } from '../src/ui';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  TextInput: vi.fn(() => null),
}));
vi.mock('../src/ui', () => ({ colors: {}, Button: vi.fn(() => null) }));
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return { ...react, useState: vi.fn(react.useState) };
});
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it.each([undefined, null])('shows an empty tip for a missing amount (%s)', (amount) => {
  const input = tipInput(amount);
  expect(input).toBe('');
  expect(parseTip(input)).toBe(0);
});

it.each(['new text', '', 'first'])('keeps edits made during a note save (%j)', async (next) => {
  let draft: unknown = 'first';
  vi.mocked(useState).mockReturnValueOnce([
    draft,
    (update) => {
      draft = typeof update === 'function' ? update(draft) : update;
    },
  ]);
  let finish!: () => void;
  const save = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  renderToStaticMarkup(
    createElement(PaymentNote, { t: DICTIONARIES.en, about: '10:00', note: '', save }),
  );
  const submit = vi.mocked(Button).mock.calls.at(-1)![0].onPress;
  const pending = submit();
  submit();
  vi.mocked(TextInput).mock.calls.at(-1)![0].onChangeText!(next);
  finish();
  await pending;
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith('first');
  expect(draft).toBe(next === 'first' ? undefined : next);
});
