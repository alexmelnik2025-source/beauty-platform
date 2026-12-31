import { createElement, type ReactNode } from 'react';
import {
  Pressable as NativePressable,
  StyleSheet,
  Text,
  type PressableProps,
  type TextProps,
} from 'react-native';
import { beforeEach, expect, it, vi } from 'vitest';
import { IconLines } from '../src/IconLines';
import { chipStyles } from '../src/screens/chipStyles';
import { Button, Pressable, colors } from '../src/ui';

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

it.each(['', '  '])(
  'falls back to the visible action for a blank accessible name %j',
  (a11yLabel) => {
    const html = render(
      createElement(Button, { label: 'Retry', a11yLabel, busy: true, onPress: vi.fn() }),
    );
    expect(html).toContain('aria-label="Retry"');
    expect(html).toContain('aria-busy="true"');
  },
);

it.each([true, false])('announces tab selection (%s) once for a line icon', (selected) => {
  const html = render(
    createElement(
      Pressable,
      {
        accessibilityRole: 'tab',
        accessibilityLabel: 'Calendar',
        accessibilityState: { selected },
      },
      createElement(IconLines, {
        paths: [
          [],
          [[0, 0]],
          [
            [0, 0],
            [4, 4],
            [8, 0],
          ],
        ],
        color: colors.ink,
      }),
    ),
  );
  expect(html.match(/aria-label="[^"]*"/g)).toEqual(['aria-label="Calendar"']);
  expect(html).toContain(`aria-selected="${selected}"`);
  expect(html).not.toContain('aria-pressed');
});

it('ignores a second press until a failed action settles and allows a retry', async () => {
  const onPress = vi
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(undefined);
  render(createElement(Button, { label: 'Save', onPress }));
  const press = vi.mocked(NativePressable).mock.calls[0]![0].onPress as () => Promise<void>;
  const first = press();
  await press();
  expect(onPress).toHaveBeenCalledTimes(1);
  await expect(first).rejects.toThrow('offline');
  await press();
  expect(onPress).toHaveBeenCalledTimes(2);
});

function luminance(hex: string) {
  function linear(offset: number) {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }
  return 0.2126 * linear(1) + 0.7152 * linear(3) + 0.0722 * linear(5);
}

it.each([false, true])(
  'keeps compact primary text readable and allows wrapping (selected=%s)',
  (selected) => {
    const label = 'Confirm appointment changes';
    render(createElement(Button, { label, compact: true, selected, onPress: vi.fn() }));
    const { style } = vi.mocked(NativePressable).mock.calls[0]![0];
    const button = StyleSheet.flatten(
      typeof style === 'function' ? style({ pressed: false }) : style,
    )!;
    const text = vi.mocked(Text).mock.calls[0]![0];
    const caption = StyleSheet.flatten(text.style)!;
    const a = luminance(String(caption.color));
    const b = luminance(String(button.backgroundColor));
    expect((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toBeGreaterThanOrEqual(4.5);
    expect(text.numberOfLines).toBeUndefined();
    expect(text.allowFontScaling).not.toBe(false);
    for (const target of [button, chipStyles.button]) {
      expect(target.minHeight).toBeGreaterThanOrEqual(44);
      expect(target.minWidth).toBeGreaterThanOrEqual(44);
      expect(target.maxWidth).toBe('100%');
      expect(target).not.toHaveProperty('height');
    }
    for (const line of [caption, chipStyles.label]) {
      expect(line.maxWidth).toBe('100%');
      expect(line).not.toHaveProperty('height');
    }
  },
);
