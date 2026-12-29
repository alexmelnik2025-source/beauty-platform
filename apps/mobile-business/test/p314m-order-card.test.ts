import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import type { BusinessApi } from '../src/api';
import { OrderCard, OrderTab } from '../src/screens/OrderCard';
import { PurchaseVat, purchaseLabel } from '../src/screens/ProductPurchase';
import { formWords } from '../src/screens/productFormWords';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
vi.mock('../src/screens/ShippingOrderRow', async () => ({
  OrdersBusy: (await import('react')).createContext(false),
}));
vi.mock('../src/screens/OrderSheet', () => ({ OrderPhoto: () => null }));
const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it.each([
  ['', '12 zł', '12 zł'],
  ['Gel', '  ', 'Gel'],
  ['Gel', '12 zł', 'Gel · 12 zł'],
])('shows only available parts of a finished order (%s, %s)', (product, detail, summary) => {
  const html = render(
    createElement(OrderCard, {
      api: {} as BusinessApi,
      client: 'Anna',
      product,
      detail,
      finished: 'Done',
      label: ['Done', 'Anna', product, detail].join(' · '),
      onPress: vi.fn(),
    }),
  );
  expect(html).toContain('>' + summary + '<');
  expect(html).toContain('aria-label="Done · Anna · ' + summary + '"');
});

it.each([
  [0, 'Open · 0'],
  [22, 'Open · 22'],
  [-1, 'Open'],
  [NaN, 'Open'],
  [1.5, 'Open'],
] as const)('shows a valid count only (%s)', (count, expected) => {
  expect(
    render(
      createElement(OrderTab, {
        label: 'Open',
        count,
        selected: true,
        disabled: false,
        onPress: vi.fn(),
      }),
    ),
  ).toContain('>' + expected + '<');
});

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'shows a net purchase only with a valid VAT rate (%s)',
  (locale) => {
    const money = vi.fn(String);
    const preview = (vat: number | null | undefined) =>
      render(
        createElement(PurchaseVat, {
          locale,
          vat,
          cost: '123',
          hasVat: true,
          money,
          onChange: vi.fn(),
        }),
      );
    for (const vat of [undefined, null, 0, -23, 0.01, 101, Infinity, NaN]) {
      expect(purchaseLabel(locale, vat, true)).toBe(formWords[locale].cost);
      expect(preview(vat)).not.toContain('role="switch"');
    }
    expect(money).not.toHaveBeenCalled();
    expect(preview(23)).toContain('>10000<');
    expect(purchaseLabel(locale, 7.5, true)).toContain(locale === 'en' ? '7.5%' : '7,5%');
  },
);
