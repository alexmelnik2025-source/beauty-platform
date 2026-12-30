import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { BookingProduct } from '../src/bookingProducts';
import { formatPrice } from '../src/format';
import { DICTIONARIES, fill, LOCALES } from '../src/i18n';
import { BookingProductsCard } from '../src/screens/BookingProductsCard';
import { bookingProductsWords } from '../src/screens/bookingProductsWords';
import { cartText } from '../src/shop';

vi.mock('react-native', () => ({
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: { children: ReactNode }) => children,
  Text: ({ children }: { children: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../src/screens/market/ProductCard', () => ({ ProductPhoto: () => null }));
vi.mock('../src/ui', () => ({
  colors: {},
  Card: ({ children }: { children: ReactNode }) => children,
  Pressable: ({
    accessibilityLabel,
    disabled,
  }: {
    accessibilityLabel: string;
    disabled: boolean;
  }) => createElement('button', { 'aria-label': accessibilityLabel, disabled }),
}));

const product: BookingProduct = {
  id: 'oil',
  name: 'Oil',
  variantLabel: 'Light',
  brand: null,
  photoId: null,
  priceGrosze: 1250,
  available: true,
  category: null,
  catalogProductId: null,
  description: null,
};

function render(locale: (typeof LOCALES)[number], stock: Partial<BookingProduct>, previous = true) {
  const item = { ...product, ...stock };
  return renderToStaticMarkup(
    createElement(BookingProductsCard, {
      items: { currency: 'PLN', previous: previous ? [item] : [], other: previous ? [] : [item] },
      locale,
      t: DICTIONARIES[locale],
      failure: null,
      retry: vi.fn(),
      disabled: false,
      selected: ['oil', 'oil'],
      change: vi.fn(),
    }),
  );
}

it.each(LOCALES)(
  'explains unavailable previous and extra items but keeps removal and totals in %s',
  (locale) => {
    const t = DICTIONARIES[locale];
    for (const html of [
      render(locale, { available: false }),
      render(locale, { stockQuantity: 0 }, false),
    ]) {
      expect(html).toContain('>' + t.shop.soldOut + '<');
      expect(html).toContain('aria-label="' + t.visitProducts.reserve + ': Oil · Light" disabled');
      expect(html).toContain('aria-label="' + cartText[locale].decrease + ': Oil · Light">');
      expect(html).toContain(
        fill(bookingProductsWords[locale].after, { amount: formatPrice(2500, 'PLN', locale) }),
      );
    }
  },
);

it('distinguishes the selected limit from sold out and untracked stock', () => {
  const label = 'aria-label="' + DICTIONARIES.en.visitProducts.reserve + ': Oil · Light"';
  const limit = render('en', { stockQuantity: 2 });
  expect(limit).not.toContain(DICTIONARIES.en.shop.soldOut);
  expect(limit).toContain(label + ' disabled');
  expect(render('en', { stockQuantity: null })).toContain(label + '>');
});
