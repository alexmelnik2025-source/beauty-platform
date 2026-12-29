import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { Button, Chip, Disclosure, Pressable } from '../src/ui';
import { ProfileIcon } from '../src/screens/profile/ProfileIcon';

import {
  Pressable as NativePressable,
  StyleSheet,
  Text,
  type PressableProps,
  type TextProps,
} from 'react-native';

vi.mock('react-native', async () => {
  const native = await vi.importActual<typeof import('react-native')>('react-native-web');
  return {
    ...native,
    Pressable: vi.fn((props: PressableProps) => createElement(native.Pressable, props)),
    Text: vi.fn((props: TextProps) => createElement(native.Text, props)),
  };
});
vi.mock('../src/screens/useLargeText', () => ({ useLargeText: () => true }));
const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it.each(['', '  '])('keeps the visible name when the spoken override is %j', (a11yLabel) => {
  const props = { label: 'Zapisz', a11yLabel, onPress: vi.fn() };
  expect.soft(render(createElement(Button, props))).toContain('aria-label="Zapisz"');
  expect(render(createElement(Chip, { ...props, pressed: true }))).toContain('aria-label="Zapisz"');
});

it('keeps the spoken name and state separate from symbols', () => {
  const chip = render(
    createElement(Chip, {
      label: '🇺🇦 UA',
      a11yLabel: 'Українська',
      pressed: true,
      onPress: vi.fn(),
    }),
  );
  expect(chip).toContain('aria-label="Українська"');
  expect(chip).toContain('aria-pressed="true"');
  const more = render(createElement(Disclosure, { label: 'Ещё', children: null }));
  expect(more).toContain('aria-label="Ещё"');
  expect(more).toContain('aria-expanded="false"');
});

it('keeps the large-text profile icon out of the named button', () => {
  const html = render(
    createElement(
      Pressable,
      { accessibilityRole: 'button', accessibilityLabel: 'Language' },
      createElement(ProfileIcon, { name: 'language' }),
    ),
  );
  expect(html.match(/aria-label="[^"]*"/g)).toEqual(['aria-label="Language"']);
  expect(html).toContain('aria-hidden="true"');
});

it('allows long button and filter labels to grow vertically within a narrow parent', () => {
  const props = { label: 'Długanazwasalonu'.repeat(4), onPress: vi.fn() };
  for (const control of [
    createElement(Button, props),
    createElement(Chip, { ...props, pressed: false, compact: true }),
  ]) {
    expect(render(control)).toContain(props.label);
    const style = vi.mocked(NativePressable).mock.lastCall?.[0].style;
    const box = StyleSheet.flatten(typeof style === 'function' ? style({ pressed: false }) : style);
    expect(box?.maxWidth).toBe('100%');
    expect(box?.height).toBeUndefined();
    const text = vi.mocked(Text).mock.lastCall?.[0];
    expect(text?.children).toBe(props.label);
    expect(text?.allowFontScaling).not.toBe(false);
    expect(text?.numberOfLines).toBeUndefined();
  }
});
