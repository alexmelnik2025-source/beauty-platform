import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import type { BusinessApi, Product, ProductList } from '../src/api';
import { pl } from '../src/locales/pl';
import { ProductListSection } from '../src/screens/ProductListSection';

vi.mock('react-native', () => vi.importActual('react-native-web'));

const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const wax: Product = {
  id: 'wax',
  name: 'Wax',
  active: true,
  priceGrosze: 2500,
  stockQuantity: 5,
  lowStockAt: null,
  effectiveLowStockAt: null,
  lowStock: false,
  purchasePriceGrosze: null,
  supplier: null,
  barcode: null,
  inSalonShop: true,
  inMarketplace: false,
  catalogProductId: null,
};

function render(inventory: Partial<ProductList> | null, loadFailed = false) {
  return renderToStaticMarkup(
    createElement(ProductListSection, {
      api: {} as BusinessApi,
      t: pl,
      locale: 'pl',
      salon: {
        orgId: 'org',
        locationId: 'loc',
        city: '',
        orgName: 'Org',
        locationName: 'Salon',
        currency: 'PLN',
        role: 'owner',
      },
      inventory: inventory as ProductList | null,
      loadFailed,
      onProductsChanged: vi.fn(),
      onReload: async () => {},
      header: createElement('div'),
      expandedId: null,
      onSelect: vi.fn(),
    }),
  );
}

it('announces an empty inventory separately from a pending or failed read', () => {
  const empty = render({ products: [], sold30Days: [] });
  expect(empty).toContain(pl.products.empty);
  expect(empty).toContain('role="status"');
  expect(empty).not.toContain('products-search');
  expect(render(null)).toContain(pl.loading);
  const failed = render(null, true);
  expect(failed).not.toContain(pl.loading);
  expect(failed).not.toContain(pl.products.empty);
});

it('keeps products visible without sales statistics', () => {
  expect(render({ products: [wax] })).toContain('aria-label="Wax"');
});

it('shows products without supplier information', () => {
  const { supplier: _supplier, ...partial } = wax;
  expect(render({ products: [partial as Product], sold30Days: [] })).toContain('aria-label="Wax"');
});

it('mounts only the first batch of a large catalogue with accessible row names', () => {
  const products = Array.from({ length: 2000 }, (_, i) => ({
    ...wax,
    id: String(i),
    name: 'Wax ' + i,
  }));
  const html = render({ products, sold30Days: [] });
  expect(html.match(/aria-label="Wax \d+"/g)).toHaveLength(8);
  expect(html).toContain('aria-expanded="false"');
});
