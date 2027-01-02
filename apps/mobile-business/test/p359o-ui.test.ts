import { createElement, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, type PressableProps, type TextProps } from 'react-native';
import { beforeEach, expect, it, vi } from 'vitest';
import { DICTIONARIES } from '../src/i18n';
import { Disclosure, ErrorText, Heading } from '../src/ui';

vi.mock('react-native', async () => {
  const web = await vi.importActual<typeof import('react-native')>('react-native-web');
  return {
    ...web,
    Pressable: vi.fn((props: PressableProps) => createElement(web.Pressable, props)),
    Text: vi.fn((props: TextProps) => createElement(web.Text, props)),
  };
});
const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

beforeEach(() => vi.clearAllMocks());

function expectDoubleSizeText(text: TextProps) {
  expect(text.allowFontScaling).not.toBe(false);
  // A zero multiplier means that the system font scale has no upper limit.
  expect(text.maxFontSizeMultiplier || Infinity).toBeGreaterThanOrEqual(2);
  expect(text.numberOfLines).toBeUndefined();
  expect(text.adjustsFontSizeToFit).not.toBe(true);
  const style = StyleSheet.flatten(text.style);
  expect(style?.height).toBeUndefined();
  expect(style?.maxHeight).toBeUndefined();
}

it.each([false, true])('keeps the level-one heading scalable to 200%% (compact=%s)', (compact) => {
  const title = DICTIONARIES.uk.salonCountry.location;
  render(createElement(Heading, { compact, children: title }));
  const text = vi.mocked(Text).mock.calls[0]![0];
  expect(text).toMatchObject({ role: 'heading', 'aria-level': 1, children: title });
  expectDoubleSizeText(text);
});

it('preserves the field error ID on a scalable alert and omits the alert when the error clears', () => {
  const nativeID = 'country-error';
  const message = DICTIONARIES.en.salonCountry.invalid;
  render(createElement(ErrorText, { nativeID, children: message }));
  const text = vi.mocked(Text).mock.calls[0]![0];
  expect(text).toMatchObject({ role: 'alert', nativeID, children: message });
  expectDoubleSizeText(text);
  expect(render(createElement(ErrorText, { nativeID, children: '' }))).toBe('');
});

it('gives a long disclosure a named touch target that can grow with 200% text', () => {
  const label = DICTIONARIES.pl.salonCountry.company;
  render(createElement(Disclosure, { label, children: null }));
  const control = vi.mocked(Pressable).mock.calls[0]![0];
  expect(control).toMatchObject({
    accessibilityLabel: label,
    accessibilityRole: 'button',
    accessibilityState: { expanded: false },
  });
  const { style } = control;
  const target = StyleSheet.flatten(
    typeof style === 'function' ? style({ pressed: false }) : style,
  );
  expect(target?.minWidth).toBeGreaterThanOrEqual(44);
  expect(target?.minHeight).toBeGreaterThanOrEqual(44);
  expect(target?.height).toBeUndefined();
  expect(target?.maxHeight).toBeUndefined();
  const text = vi.mocked(Text).mock.calls[0]![0];
  expect(text.children).toContain(label);
  expectDoubleSizeText(text);
});
