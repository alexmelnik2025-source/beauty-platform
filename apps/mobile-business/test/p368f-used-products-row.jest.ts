import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import { BusinessApi } from '../src/api';
import { UsedProductsRow } from '../src/screens/UsedProductsRow';
import { usedProductsWords } from '../src/screens/usedProductsWords';
import type { VisitSaleProduct } from '../src/stock';

jest.mock('react-native', () => {
  const web = jest.requireActual<typeof import('react-native')>('react-native-web');
  // Keep the row's layout rules inline so the rendered markup exposes them.
  return { ...web, StyleSheet: { ...web.StyleSheet, create: (styles: object) => styles } };
});
jest.mock('../src/screens/SaleProductRow', () => ({
  ProductPhoto: ({ cardId }: { cardId: string }) => createElement('span', { 'data-card': cardId }),
}));
const { renderToStaticMarkup } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
const words = usedProductsWords.uk;
function product(index: number): VisitSaleProduct {
  return {
    id: String(index),
    name: 'Кондиціонер'.repeat(30) + index,
    active: true,
    priceGrosze: 100,
    stockQuantity: 1,
    reserved: 0,
    lowStockAt: null,
    effectiveLowStockAt: null,
    lowStock: false,
    purchasePriceGrosze: null,
    supplier: null,
    barcode: null,
    inSalonShop: false,
    inMarketplace: false,
    catalogProductId: 'card-' + index,
  };
}
function render(products: VisitSaleProduct[]) {
  return renderToStaticMarkup(
    createElement(
      'div',
      { style: { width: 320 } },
      createElement(UsedProductsRow, {
        api: new BusinessApi('', { get: async () => null, set: async () => {} }),
        salon: {
          orgId: 'org',
          orgName: 'Org',
          locationId: 'loc',
          locationName: 'Salon',
          city: '',
          role: 'owner',
          currency: 'PLN',
        },
        words,
        products,
        disabled: false,
        onOpen: jest.fn(),
      }),
    ),
  );
}

it.each([0, 3, 4, 103])(
  'keeps the picker and help separately labelled for %i products at 320px',
  (count) => {
    const products = Array.from({ length: count }, (_, i) => product(i));
    const html = render(products);
    const buttons = html.match(/<button\b[^>]*>/g) ?? [];
    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toContain(
      `aria-label="${[words.title, ...products.map((p) => p.name)].join(' · ')}"`,
    );
    expect(buttons[0]).not.toContain('disabled');
    expect(buttons[1]).toContain(`aria-label="${words.info}: ${words.title}"`);
    expect(buttons[1]).toContain('aria-expanded="false"');
    expect(html).toMatch(/<button[^>]*><\/button>.*<button/);
    expect(html).toContain('flex-wrap:wrap');
    expect(html).toContain('flex-shrink:1');
    expect(html).toContain('max-width:100%');
    expect(html).toMatch(/<div [^>]*aria-hidden="true"[^>]*>[^<]+<\/div>/);
    const preview = html.split('</button>')[2]!;
    expect(preview).toMatch(/^<div [^>]*aria-hidden="true"/);
    expect(preview.match(/data-card="[^"]+"/g) ?? []).toEqual(
      products.slice(0, 3).map((p) => `data-card="${p.catalogProductId}"`),
    );
    const visible = html.replace(/<[^>]+>/g, '');
    const more = count > 3 ? `+${count - 3}` : '';
    expect(visible).toBe(`${words.title}i${more}${count ? '›' : '+'}`);
  },
);
