import { createElement, type ReactNode } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, type PressableProps } from 'react-native';
import { beforeEach, expect, it, vi } from 'vitest';
import { CalendarTimePicker, TimeWheels } from '../src/CalendarTimePicker';
import { DICTIONARIES } from '../src/i18n';

vi.mock('react-native', async () => {
  const web = await vi.importActual<typeof import('react-native')>('react-native-web');
  return {
    ...web,
    useWindowDimensions: vi.fn(),
    Pressable: vi.fn((props: PressableProps) => createElement(web.Pressable, props)),
  };
});
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const t = DICTIONARIES.pl;
const viewport = (width: number, fontScale: number) =>
  vi.mocked(useWindowDimensions).mockReturnValue({ width, height: 640, scale: 1, fontScale });
beforeEach(() => {
  vi.clearAllMocks();
  viewport(320, 2);
});

function wheels(value: string, step: number, end = false, words = t) {
  vi.mocked(Pressable).mockClear();
  const onChange = vi.fn();
  const label = end ? words.touch.end : words.touch.start;
  const html = renderToStaticMarkup(
    createElement(TimeWheels, { value, step, end, t: words, label, onChange }),
  );
  const buttons = vi.mocked(Pressable).mock.calls.map(([props]) => props);
  function press(unit: string, n: number) {
    const button = buttons.find((b) => b.accessibilityLabel === unit + ' ' + n);
    expect(button?.onPress).toBeTypeOf('function');
    button!.onPress!({} as Parameters<NonNullable<PressableProps['onPress']>>[0]);
  }
  return { html, buttons, onChange, press };
}

it.each([5, 10, 15, 30])(
  'keeps early and late times and a saved minute between %i-minute ticks',
  (step) => {
    const { buttons, press, onChange } = wheels('02:03', step);
    const hours = Array.from({ length: 24 }, (_, i) => t.touch.hours + ' ' + i);
    const minutes = Array.from({ length: 60 / step }, (_, i) => i * step);
    minutes.splice(1, 0, 3);
    expect(buttons.map((b) => b.accessibilityLabel)).toEqual([
      ...hours,
      ...minutes.map((n) => t.touch.minutes + ' ' + n),
    ]);
    press(t.touch.hours, 23);
    press(t.touch.minutes, step);
    expect(onChange.mock.calls).toEqual([['23:03'], ['02:' + String(step).padStart(2, '0')]]);
  },
);

it('clears minutes at the end of day and restores the grid when leaving midnight', () => {
  const late = wheels('23:57', 15, true);
  late.press(t.touch.hours, 24);
  expect(late.onChange).toHaveBeenCalledWith('24:00');
  const end = wheels('24:00', 15, true);
  expect(end.buttons.slice(25).map((b) => b.accessibilityLabel)).toEqual([t.touch.minutes + ' 0']);
  end.press(t.touch.hours, 0);
  expect(end.onChange).toHaveBeenCalledWith('00:00');
  const early = wheels('00:00', 15, true);
  early.press(t.touch.minutes, 15);
  expect(early.onChange).toHaveBeenCalledWith('00:15');
});

it.each(Object.entries(DICTIONARIES))(
  'labels the selected buttons and both groups in %s at 320px and 200%%',
  (_, words) => {
    const { html, buttons } = wheels('23:45', 15, true, words);
    const { hours, minutes, end } = words.touch;
    for (const unit of [hours, minutes])
      expect(html).toContain('aria-label="' + end + ' · ' + unit + '"');
    expect(
      buttons.filter((b) => b.accessibilityState?.selected).map((b) => b.accessibilityLabel),
    ).toEqual([hours + ' 23', minutes + ' 45']);
    for (const b of buttons) {
      expect(b.accessibilityRole).toBe('button');
      const style = StyleSheet.flatten(
        typeof b.style === 'function' ? b.style({ pressed: false }) : b.style,
      );
      expect(style?.minWidth).toBeGreaterThanOrEqual(44);
      expect(style?.height).toBe(88);
    }
  },
);

it('keeps 44px targets even with small text and falls back to the salon default for a zero step', () => {
  viewport(320, 0.8);
  const { buttons, press, onChange } = wheels('00:00', 0);
  expect(buttons).toHaveLength(28);
  press(t.touch.minutes, 15);
  expect(onChange).toHaveBeenCalledWith('00:15');
  for (const b of buttons)
    expect(
      StyleSheet.flatten(typeof b.style === 'function' ? b.style({ pressed: false }) : b.style)
        ?.height,
    ).toBe(44);
});

it('uses the same fallback on wide screens without losing a disabled off-grid end', () => {
  viewport(800, 2);
  const html = renderToStaticMarkup(
    createElement(CalendarTimePicker, {
      t,
      label: t.touch.end,
      value: '23:57',
      step: 0,
      end: true,
      disabled: true,
      onChange: vi.fn(),
    }),
  );
  expect(html).toMatch(/<select[^>]*disabled/);
  expect(html.match(/<option /g)).toHaveLength(98);
  expect(html).toMatch(/value="23:57"[^>]*selected/);
  expect(html).toContain('value="24:00"');
});
