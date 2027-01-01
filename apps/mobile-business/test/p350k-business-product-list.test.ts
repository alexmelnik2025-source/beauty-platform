import * as React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { BusinessApi, Product } from '../src/api';
import { fill } from '../src/i18n';
import { pl } from '../src/locales/pl';
import { ProductListSection } from '../src/screens/ProductListSection';
import { StockToolsSection } from '../src/screens/StockToolsSection';

vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()) }));
vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/formDrafts', () => ({
  useFormDraft: (_key: string, initial: unknown) => React.useState(initial),
}));

const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: React.ReactNode): string;
}>('react-dom/server');

const p = pl.products;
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

function props(
  products: Product[],
  expandedId: string | null = null,
): React.ComponentProps<typeof ProductListSection> {
  return {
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
    inventory: { products, sold30Days: [], reserved: [] },
    loadFailed: false,
    onProductsChanged: vi.fn(),
    onReload: async () => {},
    header: React.createElement('div'),
    expandedId,
    onSelect: vi.fn(),
  };
}

function render(products: Product[], expandedId?: string) {
  return renderToStaticMarkup(React.createElement(ProductListSection, props(products, expandedId)));
}

const stockTools = (products: Product[]) => {
  const { api, t, locale, salon, inventory, onProductsChanged } = props(products);
  return renderToStaticMarkup(
    React.createElement(StockToolsSection, { api, t, locale, salon, inventory, onProductsChanged }),
  );
};

it('offers the first product but no delivery, stocktake or reorder filter for an empty list', () => {
  const html = stockTools([]);
  const populated = stockTools([wax]);
  expect(render([])).toContain(`aria-label="${p.add}"`);
  for (const label of [p.delivery, p.stocktake, p.toOrderFilter]) {
    expect(html).not.toContain(`aria-label="${label}"`);
    expect(populated).toContain(`aria-label="${label}"`);
    // They live in the shop settings, not above the products.
    expect(render([wax])).not.toContain(`aria-label="${label}"`);
  }
});

it('keeps long names distinguishable by their final characters in text and button labels', () => {
  const prefix = 'Professional styling wax '.repeat(3);
  const names = [prefix + 'Light', prefix + 'Extra'];
  const html = render(names.map((name, i) => ({ ...wax, id: String(i), name })));
  for (const name of names) {
    expect(html).toContain(`>${name}<`);
    expect(html).toContain(`aria-label="${name}"`);
  }
});

it.each([
  [0, p.stockNone, false],
  [-3, fill(pl.shop.pieces, { n: '-3' }), false],
  [1, fill(pl.shop.pieces, { n: '1' }), true],
] as const)(
  'shows stock %i and only offers write-off for positive quantities',
  (stockQuantity, stock, canWriteOff) => {
    const html = render([{ ...wax, stockQuantity }], wax.id);
    expect(html).toContain(`>${stock}<`);
    expect(html).toContain(`aria-label="${fill(p.historyFor, { name: wax.name })}"`);
    expect(html.includes(`aria-label="${fill(p.writeOffFor, { name: wax.name })}"`)).toBe(
      canWriteOff,
    );
  },
);

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('announces a search miss after the delay and restores rows immediately on clear', () => {
  vi.useFakeTimers();
  // Preserve state between shallow renders so the real search callback and timer run.
  const state: unknown[] = [];
  let cursor = 0;
  vi.spyOn(React, 'useState').mockImplementation((initial?: unknown) => {
    const index = cursor++;
    if (index === state.length) state.push(initial);
    return [
      state[index],
      (value: unknown) => {
        state[index] = value;
      },
    ];
  });
  vi.spyOn(React, 'useMemo').mockImplementation((read) => read());
  vi.spyOn(React, 'useRef').mockImplementation((current: unknown) => ({ current }));
  vi.spyOn(React, 'useEffect').mockImplementation((effect) => {
    effect();
  });

  const input = props([wax]);
  function readList() {
    cursor = 0;
    const list = ProductListSection(input) as React.ReactElement<{
      data: Product[];
      ListHeaderComponent: React.ReactNode;
    }>;
    return list.props;
  }
  type Field = {
    children?: React.ReactNode;
    testID?: string;
    onChangeText?: (text: string) => void;
    role?: string;
    accessibilityLiveRegion?: string;
  };
  function fields(node: React.ReactNode): Field[] {
    return React.Children.toArray(node).flatMap((child) =>
      React.isValidElement<Field>(child) ? [child.props, ...fields(child.props.children)] : [],
    );
  }
  const header = () => fields(readList().ListHeaderComponent);
  const search = () => header().find((field) => field.testID === 'products-search')!;
  search().onChangeText!('missing');
  expect(readList().data).toEqual([wax]);
  vi.advanceTimersByTime(120);
  expect(readList().data).toEqual([]);
  expect(header()).toContainEqual(
    expect.objectContaining({
      testID: 'products-search-none',
      children: p.searchNone,
      role: 'status',
      accessibilityLiveRegion: 'polite',
    }),
  );
  search().onChangeText!('');
  expect(readList().data).toEqual([wax]);
  expect(header().some((field) => field.testID === 'products-search-none')).toBe(false);
});
