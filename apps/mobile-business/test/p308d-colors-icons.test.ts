import { expect, it } from 'vitest';
import { colors } from '../src/colors';

function luminance(hex: string) {
  function linear(offset: number) {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }
  return 0.2126 * linear(1) + 0.7152 * linear(3) + 0.0722 * linear(5);
}

it.each([
  ['paid visit stripe', colors.paidBorder, colors.visitPaid],
  ['waiting visit stripe', colors.waitingBorder, colors.visitWaiting],
  ['cancelled visit badge outline', colors.cancelledBorder, colors.visitCancelled],
  ['previous period bar', colors.paidBorder, colors.card],
])('%s meets 3:1 non-text contrast against its background', (_, mark, background) => {
  const a = luminance(mark);
  const b = luminance(background);
  expect((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toBeGreaterThanOrEqual(3);
});
