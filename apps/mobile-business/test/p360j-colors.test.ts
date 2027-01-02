import { expect, it } from 'vitest';
import { colors } from '../src/colors';

function luminance(hex: string) {
  expect(hex).toMatch(/^#[a-f\d]{6}$/i);
  function linear(offset: number) {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }
  return 0.2126 * linear(1) + 0.7152 * linear(3) + 0.0722 * linear(5);
}

it.each(['card', 'background', 'soft'] as const)(
  'keeps placeholder text at AA contrast on %s',
  (surface) => {
    const text = luminance(colors.placeholder);
    const background = luminance(colors[surface]);
    expect(
      (Math.max(text, background) + 0.05) / (Math.min(text, background) + 0.05),
    ).toBeGreaterThanOrEqual(4.5);
  },
);
