import { describe, expect, it, jest } from '@jest/globals';
import { createElement as h, type ReactNode } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { basketParts } from '../src/locales/basketParts';
import { fill } from '../src/i18n';
import { marketPrice, type SellerOrder } from '../src/shop';
import { OrderSummary } from '../src/screens/market/OrderSummary';
import { createDock, DockArea, DockContext } from '../src/screens/market/dock';

jest.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: { children: ReactNode }) => h('div', null, children),
  Text: ({ children }: { children: ReactNode }) => h('span', null, children),
}));
jest.mock('../src/ui', () => ({
  colors: {},
  ErrorText: 'aside',
  Pressable: (props: {
    accessibilityRole: string;
    accessibilityLabel: string;
    disabled: boolean;
    children: ReactNode;
  }) =>
    h(
      'button',
      {
        role: props.accessibilityRole,
        'aria-label': props.accessibilityLabel,
        disabled: props.disabled,
      },
      props.children,
    ),
}));

const order: SellerOrder = {
  offer: {
    productId: 'item',
    available: true,
    priceGrosze: 2499,
    currency: 'PLN',
    salon: { name: 'Studio', slug: 'studio', city: 'Warszawa', addressLine: 'Polna 2' },
    fulfillment: ['shipping'],
    shippingPriceGrosze: 1200,
    freeShippingFromGrosze: 10000,
  },
  items: [{ productId: 'item', quantity: 2 }],
  checkoutItems: [{ productId: 'item', quantity: 2 }],
  deliveryItems: [{ productId: 'item', quantity: 2, expectedPriceGrosze: 2499 }],
  subtotal: 4998,
  courier: true,
  fee: 1200,
};

describe.each(['pl', 'en', 'uk', 'ru'] as const)('Order summary in %s', (locale) => {
  const words = basketParts[locale];
  const props = { order, locale, label: words.order, disabled: false, submit: jest.fn() };
  const price = (amount: number) => marketPrice(amount, 'PLN', locale);

  it('omits the inactive form and its warning when the summary moves into the card', () => {
    expect(render(h(OrderSummary, { ...props, hidden: true, notice: words.changed }))).toBe('');
    const pickup = render(h(OrderSummary, props));
    expect(pickup).toContain(words.atSalon);
    expect(pickup).toContain(price(4998));
    expect(pickup).not.toContain(price(1200));
  });

  it('shows the shipping threshold and disables the labelled button while submitting', () => {
    const html = render(
      h(OrderSummary, { ...props, delivery: true, busy: true, notice: words.changed }),
    );
    expect(html).toContain(fill(words.freeFrom, { price: price(10000) }));
    expect(html).toContain(price(1200));
    expect(html).toContain(words.onDelivery);
    expect(html).toContain(price(6198));
    expect(html).toContain(words.changed);
    expect(html).toContain(`role="button" aria-label="${words.order}" disabled`);
  });

  it('shows free delivery without an optional threshold', () => {
    const free = {
      ...order,
      fee: 0,
      offer: { ...order.offer, freeShippingFromGrosze: undefined, shippingPriceGrosze: 0 },
    };
    const html = render(h(OrderSummary, { ...props, order: free, delivery: true }));
    expect(html).toContain(words.delivery);
    expect(html).toContain(words.free);
    expect(html).toContain(price(4998));
  });
});

it('keeps the dock separate from the form and stops notifying a detached listener', () => {
  const dock = createDock();
  const notify = jest.fn();
  const detach = dock.subscribe(notify);
  const summary = h(OrderSummary, {
    order,
    locale: 'en',
    label: basketParts.en.order,
    disabled: false,
    submit: jest.fn(),
  });
  expect(render(h(DockContext, { value: dock }, summary))).toBe('');
  expect(render(h(DockArea, { dock }))).toBe('');
  dock.show(summary);
  expect(render(h(DockArea, { dock }))).toBe(render(summary));
  detach();
  dock.show(null);
  expect(render(h(DockArea, { dock }))).toBe('');
  expect(notify).toHaveBeenCalledTimes(1);
});
