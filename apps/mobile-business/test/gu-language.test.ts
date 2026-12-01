import { createElement, useState, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { DICTIONARIES } from '../src/i18n';
import { LanguagePicker } from '../src/screens/LanguagePicker';
import { Pressable } from '../src/ui';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return { ...react, useState: vi.fn(react.useState) };
});
vi.mock('../src/ui', async (original) => {
  const ui = await original<typeof import('../src/ui')>();
  return { ...ui, Pressable: vi.fn(ui.Pressable) };
});
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it('changes language once when two presses arrive before the picker closes', () => {
  vi.mocked(useState).mockReturnValueOnce([true, vi.fn()]);
  const onLocale = vi.fn();
  renderToStaticMarkup(
    createElement(LanguagePicker, { t: DICTIONARIES.pl, locale: 'pl', onLocale }),
  );
  const option = vi
    .mocked(Pressable)
    .mock.calls.find(([p]) => p.accessibilityLanguage === 'uk')![0];
  const press = option.onPress as () => void;
  press();
  press();
  expect(onLocale.mock.calls).toEqual([['uk']]);
});
