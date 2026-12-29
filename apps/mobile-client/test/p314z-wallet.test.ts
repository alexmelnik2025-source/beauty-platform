import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { WalletProgress } from '../src/screens/WalletProgress';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

function progress(value: number, total: number) {
  return renderToStaticMarkup(createElement(WalletProgress, { value, total, label: 'Balance' }));
}

it('does not render a misleading progress bar for an incomplete balance response', () => {
  const incomplete = JSON.parse('{}') as { balanceGrosze: number; amountGrosze: number };
  expect.soft(progress(incomplete.balanceGrosze, 5000)).not.toContain('role="progressbar"');
  expect.soft(progress(100, incomplete.amountGrosze)).not.toContain('role="progressbar"');
});

it.each([
  [0, 5000, 0],
  [1, 1000000000, 0.0000001],
  [999999999, 1000000000, 99.9999999],
  [5000, 5000, 100],
  [6000, 5000, 100],
  [0, 0, 0],
])('keeps the accessible percentage for %i of %i', (value, total, expected) => {
  const html = progress(value, total);
  expect(html).toContain('aria-label="Balance"');
  expect(Number(html.match(/aria-valuenow="([^"]+)"/)?.[1])).toBeCloseTo(expected, 9);
});
