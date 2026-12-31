import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import type { GiftVoucherSettings } from '../src/api';
import { pl } from '../src/locales/pl';
import { VoucherSplit } from '../src/screens/VoucherSplit';
import { amountsText, sellingForm, voucherMoney } from '../src/voucherOrders';

vi.mock('react-native', () => ({
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: { children: ReactNode }) => children,
  Text: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../src/ui', () => ({ colors: {}, Pressable: () => 'method' }));
vi.mock('../src/screens/TillCloseSection', () => ({}));

const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it.each(['100', null, undefined, 0.5, -1, Number.MAX_SAFE_INTEGER + 1])(
  'does not present invalid grosze %j as a price',
  (amount) => {
    expect(voucherMoney(amount as number, 'PLN', 'pl')).toBe('—');
  },
);

it('keeps a single grosz in a price but rejects it in whole-unit presets', () => {
  expect(voucherMoney(1, 'PLN', 'pl')).toContain('0,01');
  expect(amountsText([100, 101])).toBe('');
  expect(amountsText([100, 10_000_000])).toBe('1, 100000');
  expect(amountsText([10_000_100])).toBe('');
});

it('leaves absent settings blank', () => {
  expect(sellingForm(null as unknown as GiftVoucherSettings)).toEqual({
    amounts: '',
    min: '',
    max: '',
  });
});

function render(balanceGrosze: unknown, split: unknown) {
  return renderToStaticMarkup(
    createElement(VoucherSplit, {
      t: pl,
      locale: 'pl',
      currency: 'PLN',
      disabled: false,
      setMethod: vi.fn(),
      balanceGrosze: balanceGrosze as number,
      split: split as { voucher: number; rest: number },
    }),
  );
}

it.each([
  [100, null],
  [100, { voucher: 100 }],
  ['100', { voucher: 100, rest: 1 }],
  [100, { voucher: '100', rest: 1 }],
  [100, { voucher: 100, rest: '1' }],
  [100, { voucher: 101, rest: 0 }],
  [100, { voucher: 100, rest: -1 }],
  [100, { voucher: 100, rest: 0.5 }],
] as const)('shows only an error for an invalid split %j / %j', (balance, split) => {
  expect(render(balance, split)).toBe(pl.error.generic);
});

it('offers a one-grosz top-up when the tip must be paid separately', () => {
  const view = render(100, { voucher: 100, rest: 1 });
  expect(view).toContain('0,01');
  expect(view.match(/method/g)).toHaveLength(3);
});
