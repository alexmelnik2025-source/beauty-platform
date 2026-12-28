import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { BookingProduct } from '../src/bookingProducts';
import { formatPrice } from '../src/format';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { BookingProductsCard } from '../src/screens/BookingProductsCard';
import { marketWords } from '../src/screens/marketWords';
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

const wax: BookingProduct = {
  id: 'wax',
  name: 'Wax',
  brand: null,
  photoId: null,
  priceGrosze: 1250,
  available: true,
  category: null,
  catalogProductId: null,
  description: null,
};

function render(overrides: Record<string, unknown>, locale: (typeof LOCALES)[number] = 'en') {
  const oil = { ...wax, id: 'oil', name: 'Oil', ...overrides };
  return renderToStaticMarkup(
    createElement(BookingProductsCard, {
      items: { currency: 'PLN', previous: [wax], other: [oil] },
      failure: null,
      retry: vi.fn(),
      t: DICTIONARIES[locale],
      locale,
      selected: ['wax', 'oil'],
      disabled: false,
      change: vi.fn(),
    }),
  );
}

it('does not count a missing price as free or allow another unit', () => {
  const html = render({ priceGrosze: null });
  expect(html).toContain('— after the service');
  expect(html).toContain(
    'aria-label="' + DICTIONARIES.en.visitProducts.reserve + ': Oil" disabled',
  );
  expect(html).toContain('aria-label="' + cartText.en.decrease + ': Oil">');
  expect(render({ priceGrosze: 0 })).toContain(
    formatPrice(1250, 'PLN', 'en') + ' after the service',
  );
});

it.each(LOCALES)('keeps an unnamed selection identifiable and removable in %s', (locale) => {
  const html = render({ name: null }, locale);
  const name = marketWords[locale].one;
  expect(html).toContain('>' + name + '<');
  expect(html).toContain('aria-label="' + cartText[locale].decrease + ': ' + name + '">');
  expect(html).toContain(
    'aria-label="' + DICTIONARIES[locale].visitProducts.reserve + ': ' + name + '" disabled',
  );
});

it('distinguishes variants in quantity controls without repeating an existing suffix', () => {
  for (const name of ['Wax', 'Wax · Matte']) {
    const html = render({ name, variantLabel: 'Matte' });
    expect(html).toContain('aria-label="' + cartText.en.decrease + ': Wax · Matte">');
    expect(html).toContain(
      'aria-label="' + DICTIONARIES.en.visitProducts.reserve + ': Wax · Matte">',
    );
  }
});
