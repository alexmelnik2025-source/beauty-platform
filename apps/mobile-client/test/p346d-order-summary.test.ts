import { createElement as h, type ReactNode } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { ShopProduct } from '../src/api';
import { basketParts } from '../src/locales/basketParts';
import { OrderSummary } from '../src/screens/market/OrderSummary';
import { marketPrice, sellerOrder } from '../src/shop';

type NativeProps = { children: ReactNode; style: object | object[] };
function styleOf({ style }: NativeProps) {
  return Array.isArray(style) ? Object.assign({}, ...style) : style;
}
vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  StyleSheet: { create: (styles: unknown) => styles },
  View: (props: NativeProps) => h('div', { style: styleOf(props) }, props.children),
  Text: (props: NativeProps & { numberOfLines?: number }) =>
    h('span', { style: styleOf(props), 'data-lines': props.numberOfLines }, props.children),
}));
vi.mock('../src/ui', () => ({
  colors: {},
  ErrorText: 'aside',
  Pressable: (props: { accessibilityLabel: string; disabled: boolean; children: ReactNode }) =>
    h(
      'button',
      { 'aria-label': props.accessibilityLabel, disabled: props.disabled },
      props.children,
    ),
}));

const words = basketParts.en;
const price = (amount: number) => marketPrice(amount, 'PLN', 'en');
const props = { locale: 'en', label: words.order, disabled: false, submit: vi.fn() } as const;
function product(index: number): ShopProduct {
  const id = 'serum-' + index;
  return {
    id,
    name: 'Restorative hair serum '.repeat(6).trim(),
    brand: 'A',
    category: 'skin_care',
    fromPriceGrosze: 9999999,
    photoId: null,
    ean: null,
    description: null,
    offers: [
      {
        productId: id,
        available: true,
        priceGrosze: 9999999,
        currency: 'PLN',
        salon: { name: 'Studio', slug: 'studio', city: 'Warszawa', addressLine: 'Polna 2' },
        fulfillment: ['shipping'],
        shippingPriceGrosze: 1501,
        freeShippingFromGrosze: 500000000,
      },
    ],
  };
}

it('shows zero and respects disabled checkout for an empty order', () => {
  const item = product(0);
  const order = sellerOrder([item], new Map([[item.id, 1]]));
  const empty = { ...order, items: [], checkoutItems: [], subtotal: 0 };
  const html = render(h(OrderSummary, { ...props, order: empty, disabled: true }));
  expect(html).toContain('>' + price(0) + '</span>');
  expect(html).not.toContain(price(order.subtotal));
  expect(html).not.toContain(words.delivery);
  expect(html).toContain('disabled=""');
});

it.each([
  { count: 1, total: 10001500, fee: price(1501) },
  { count: 51, total: 509999949, fee: words.free },
])(
  'allows wrapping at 320 px and shows one complete total for $count products',
  ({ count, total, fee }) => {
    const products = Array.from({ length: count }, (_, index) => product(index));
    const order = sellerOrder(products, new Map(products.map((item) => [item.id, 1])));
    const label = words.order + ' — ' + products[0]!.name;
    const html = render(
      h(
        'div',
        { style: { width: 320 } },
        h(OrderSummary, { ...props, order, delivery: true, label }),
      ),
    );
    expect(html.match(/flex-wrap:wrap/g)).toHaveLength(2);
    expect(html.match(/flex-shrink:1/g)).toHaveLength(2);
    expect(html).not.toContain('data-lines');
    expect(html).toContain('>' + fee + '</span>');
    expect(html.split('>' + price(total) + '</span>')).toHaveLength(2);
    expect(html).toContain('aria-label="' + label + '"');
    expect(html).toContain('>' + label + '</span>');
  },
);
