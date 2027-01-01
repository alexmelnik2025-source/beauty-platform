import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, Fragment, useLayoutEffect, type ReactNode } from 'react';
import type { BusinessApi, CatalogProduct, Product } from '../src/api';
import { fill } from '../src/i18n';
import { pl as t } from '../src/locales/pl';
import { ProductListSection, filterProducts } from '../src/screens/ProductListSection';
import { hasSaleStock, visitSaleProducts, visitStockLabel } from '../src/stock';

const wax: Product = {
  id: 'wax',
  name: 'Wax',
  active: true,
  priceGrosze: 2500,
  stockQuantity: 0,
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
const oil = { ...wax, id: 'oil', name: 'Oil', active: false, catalogProductId: 'oil-card' };

it('keeps depleted items with outstanding reservations in the reorder list without offering them for sale', () => {
  const deficit = { ...oil, active: true, stockQuantity: -4 };
  const products = [wax, deficit, { ...wax, id: 'paused', active: false, lowStock: true }];
  const rows = visitSaleProducts({
    products,
    sold30Days: [],
    reserved: [
      { productId: 'wax', quantity: 1 },
      { productId: 'oil', quantity: 3 },
    ],
  });
  expect(filterProducts(products, '', 'low', [])).toEqual([wax, deficit]);
  expect(
    rows.map((row) => [
      row.id,
      hasSaleStock(row.stockQuantity, row.reserved),
      visitStockLabel(row, t.products),
    ]),
  ).toEqual([
    ['wax', false, t.products.stockNone + ' · ' + fill(t.products.stockHeld, { n: '1' })],
    ['oil', false, t.products.stockNone + ' · ' + fill(t.products.stockHeld, { n: '3' })],
  ]);
});

type Control = {
  children?: ReactNode;
  accessibilityLabel?: string;
  source?: { uri: string };
  role?: string;
  onValueChange?: (active: boolean) => void;
  onChangeText?: (text: string) => void;
};
const controls = new Set<Control>();
function MockControl(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return null;
}
function MockGroup({ children }: Control) {
  return children;
}
function MockList(props: {
  data: Product[];
  ListHeaderComponent: ReactNode;
  renderItem(row: { item: Product; index: number }): ReactNode;
}) {
  return createElement(
    Fragment,
    null,
    props.ListHeaderComponent,
    props.data.map((item, index) =>
      createElement(Fragment, { key: item.id }, props.renderItem({ item, index })),
    ),
  );
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  FlatList: MockList,
  View: MockGroup,
  Text: MockControl,
  Switch: MockControl,
  Image: MockControl,
}));
jest.mock('../src/ui', () => ({ colors: {}, Button: MockControl, Pressable: MockGroup }));
jest.mock('../src/formFields', () => ({ FormField: MockControl }));

let root: { render(node: ReactNode): void; unmount(): void };
beforeEach(() => {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { createRoot } = jest.requireActual<{ createRoot(container: object): typeof root }>(
    'react-dom/client',
  );
  root = createRoot({
    nodeType: 11,
    addEventListener: () => {},
    ownerDocument: { addEventListener: () => {} },
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  jest.useRealTimers();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});
function render(products: Product[], api: Partial<BusinessApi> = {}) {
  act(() =>
    root.render(
      createElement(ProductListSection, {
        api: api as BusinessApi,
        t,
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
        inventory: { products, sold30Days: [], reserved: [] },
        loadFailed: false,
        header: createElement(Fragment),
        expandedId: null,
        onSelect: jest.fn(),
        onProductsChanged: jest.fn(),
        onReload: async () => {},
      }),
    ),
  );
}
const control = (label: string) => [...controls].find((c) => c.accessibilityLabel === label);
const statuses = () => [...controls].filter((c) => c.role === 'status').map((c) => c.children);
const visible = (name: string) => [...controls].some((c) => c.children === name);
function activeOnly(value: boolean) {
  act(() => control(t.navigation.active)!.onValueChange!(value));
}

it('replaces a filtered search miss with the empty inventory status when the last products disappear', () => {
  jest.useFakeTimers();
  render([wax, { ...oil, catalogProductId: null }]);
  act(() => control(t.products.search)!.onChangeText!('oil'));
  act(() => {
    jest.advanceTimersByTime(120);
  });
  expect(visible(oil.name)).toBe(true);
  activeOnly(true);
  expect(statuses()).toEqual([t.products.searchNone]);
  expect(visible(oil.name)).toBe(false);
  render([]);
  expect(statuses()).toEqual([t.products.empty]);
  expect(control(t.products.search)).toBeUndefined();
  expect(control(t.navigation.active)).toBeUndefined();
});

it('keeps a late card with an unknown category off the active list and shows its photo on returning to all products', async () => {
  let resolve!: (card: CatalogProduct) => void;
  const pending = new Promise<CatalogProduct>((done) => {
    resolve = done;
  });
  const catalogCard = jest.fn(() => pending);
  const photos = () => [...controls].flatMap((c) => (c.source ? [c.source.uri] : []));
  render([wax, oil], { catalogCard, absoluteUrl: (path) => path });
  expect(catalogCard).toHaveBeenCalledWith('org', 'loc', 'oil-card');
  activeOnly(true);
  await act(async () =>
    resolve({
      id: 'oil-card',
      name: oil.name,
      brand: null,
      ean: null,
      description: null,
      category: 'future-category' as CatalogProduct['category'],
      photoId: 'oil-photo',
      sellers: 1,
      editable: true,
      offeredHere: oil.id,
    }),
  );
  expect(visible(wax.name)).toBe(true);
  expect(visible(oil.name)).toBe(false);
  expect(photos()).toEqual([]);
  await act(async () => {
    control(t.navigation.active)!.onValueChange!(false);
  });
  expect(visible(oil.name)).toBe(true);
  expect(photos()).toEqual(['/v1/public/photos/oil-photo']);
  expect(catalogCard).toHaveBeenCalledTimes(1);
});
