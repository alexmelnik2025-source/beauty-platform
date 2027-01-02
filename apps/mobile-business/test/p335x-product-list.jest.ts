import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, Fragment, useLayoutEffect, type ReactNode } from 'react';
import { ApiError, type BusinessApi, type Product, type ProductList } from '../src/api';
import { fill } from '../src/i18n';
import { pl as t } from '../src/locales/pl';
import { ProductListSection } from '../src/screens/ProductListSection';
import { simpleShopWords } from '../src/screens/simpleShopWords';
import { StockToolsSection } from '../src/screens/StockToolsSection';

type Control = {
  label?: string;
  a11yLabel?: string;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  accessibilityRole?: string;
  role?: string;
  testID?: string;
  value?: string;
  disabled?: boolean;
  onPress?: () => void;
  onChangeText?: (value: string) => void;
  children?: ReactNode;
  style?: { flexWrap?: string; maxWidth?: string };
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
function MockContainer(props: Control) {
  return createElement(
    Fragment,
    null,
    createElement(MockControl, { ...props, children: null }),
    props.children,
  );
}
function MockGroup({ children }: Control) {
  return children;
}
function MockList(props: {
  data: Product[];
  initialNumToRender: number;
  ListHeaderComponent: ReactNode;
  ListFooterComponent: ReactNode;
  renderItem(row: { item: Product; index: number }): ReactNode;
}) {
  return createElement(
    Fragment,
    null,
    props.ListHeaderComponent,
    props.data
      .slice(0, props.initialNumToRender)
      .map((item, index) =>
        createElement(Fragment, { key: item.id }, props.renderItem({ item, index })),
      ),
    props.ListFooterComponent,
  );
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  useWindowDimensions: () => ({ width: 320, height: 640, fontScale: 2, scale: 1 }),
  View: MockContainer,
  Text: MockControl,
  FlatList: MockList,
  Switch: MockControl,
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Button: MockControl,
  Pressable: MockContainer,
  Card: MockGroup,
  ErrorText: MockControl,
}));
jest.mock('../src/FormScrollView', () => ({ FormCard: MockGroup, FormButton: MockControl }));
jest.mock('../src/formFields', () => ({ FormField: MockControl }));
jest.mock('../src/screens/ProductVisibility', () => ({ ProductVisibility: MockGroup }));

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
const wax: Product = {
  id: 'wax',
  name: 'Wax',
  active: true,
  priceGrosze: 2500,
  stockQuantity: 3,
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
const salon = {
  orgId: 'org',
  locationId: 'loc',
  orgName: 'Org',
  locationName: 'Salon',
  city: '',
  currency: 'PLN',
  role: 'owner' as const,
};
function mountTools(products: Partial<Product>[]) {
  act(() =>
    root.render(
      createElement(StockToolsSection, {
        api: {} as BusinessApi,
        t,
        locale: 'pl',
        salon,
        inventory: { products } as ProductList,
        onProductsChanged: jest.fn(),
      }),
    ),
  );
}
function mount(products: Partial<Product>[], expandedId: string | null = null) {
  const updateProduct = jest.fn<() => Promise<void>>().mockResolvedValue(undefined);
  const read = jest.fn<() => Promise<ProductList>>();
  const onProductsChanged = jest.fn();
  const onReload = jest.fn(async () => {});
  act(() =>
    root.render(
      createElement(ProductListSection, {
        api: {
          updateProduct,
          products: read,
          stockHistory: () => Promise.resolve({ movements: [] }),
        } as unknown as BusinessApi,
        t,
        locale: 'pl',
        salon,
        inventory: { products } as ProductList,
        loadFailed: false,
        onProductsChanged,
        onReload,
        header: createElement(Fragment),
        expandedId,
        onSelect: jest.fn(),
      }),
    ),
  );
  return { updateProduct, read, onProductsChanged, onReload };
}
const find = (label: string) =>
  [...controls].find((c) => [c.label, c.accessibilityLabel, c.a11yLabel, c.testID].includes(label));
function press(label: string) {
  const control = find(label);
  if (!control?.onPress || control.disabled) throw new Error('Unavailable: ' + label);
  control.onPress();
}

it('announces an empty catalogue without showing a search field', () => {
  mount([]);
  expect([...controls].some((c) => c.role === 'status' && c.children === t.products.empty)).toBe(
    true,
  );
  expect(find(t.products.search)).toBeUndefined();
});

it('searches beyond the initial batch, announces no matches and cancels stale queries', () => {
  jest.useFakeTimers();
  mount(
    Array.from({ length: 2000 }, (_, i) => ({
      ...wax,
      id: String(i),
      name: 'Wax ' + i,
      barcode: String(5900000000000 + i),
    })),
  );
  const search = (value: string) => act(() => find(t.products.search)!.onChangeText!(value));
  const settle = () =>
    act(() => {
      jest.advanceTimersByTime(120);
    });
  expect(find('Wax 1999')).toBeUndefined();
  search('  WAX 1999 ');
  settle();
  expect(find('Wax 1999')?.accessibilityRole).toBe('button');
  expect([...controls].some((c) => c.style?.maxWidth === '100%')).toBe(true);
  expect([...controls].some((c) => Array.isArray(c.style) && c.style[0]?.flexWrap === 'wrap')).toBe(
    true,
  );
  search('590-0000 001998');
  settle();
  expect(find('Wax 1998')).toBeDefined();
  search('missing');
  settle();
  expect(find('products-search-none')?.children).toBe(t.products.searchNone);
  search('Wax 1999');
  search('');
  settle();
  expect(find('Wax 0')).toBeDefined();
  expect(find('products-search-none')).toBeUndefined();
});

it('distinguishes omitted stock from zero', () => {
  const { stockQuantity: _stock, ...partial } = wax;
  mount([partial, { ...wax, id: 'zero', name: 'Zero', stockQuantity: 0 }]);
  expect(find('Wax')?.accessibilityHint).toContain(t.products.historyNotCounted);
  expect(find('Zero')?.accessibilityHint).toContain(t.products.stockNone);
});

it('does not present a partial valuation as the stock value', () => {
  const { priceGrosze: _price, ...partial } = wax;
  const products = [partial, { ...wax, id: 'other', name: 'Other' }];
  mountTools(products);
  act(() => press(t.products.moreStockActions));
  expect(find('products-stock-value')?.children).toContain(
    fill(t.products.stockValue, { amount: '—', n: '6' }),
  );
  mount(products);
  expect(find('Wax')?.accessibilityHint).not.toContain('NaN');
});

it('requires an explicit price when editing an incomplete response', () => {
  const { priceGrosze: _price, ...partial } = wax;
  mount([partial], wax.id);
  act(() => press(fill(t.products.changeFor, { name: wax.name })));
  expect(find(t.products.save)?.disabled).toBe(true);
});

it('preserves a real zero price, submits once per double tap and allows retry after rejection', async () => {
  const { updateProduct, onReload } = mount([{ ...wax, priceGrosze: 0 }], wax.id);
  updateProduct.mockRejectedValueOnce(new ApiError(400, 'Invalid'));
  act(() => press(fill(t.products.changeFor, { name: wax.name })));
  await act(async () => {
    press(t.products.save);
    press(t.products.save);
  });
  expect(updateProduct).toHaveBeenCalledTimes(1);
  expect(onReload).not.toHaveBeenCalled();
  await act(async () => press(t.products.save));
  expect(updateProduct).toHaveBeenLastCalledWith(
    'org',
    'loc',
    'wax',
    expect.objectContaining({ priceGrosze: 0 }),
  );
  expect(onReload).toHaveBeenCalledTimes(1);
});

it('does not publish a late verification after leaving an uncertain save', async () => {
  const { updateProduct, read, onProductsChanged } = mount([wax], wax.id);
  updateProduct.mockRejectedValueOnce(new Error('offline'));
  let resolve!: (list: ProductList) => void;
  read.mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  act(() => press(fill(t.products.changeFor, { name: wax.name })));
  await act(async () => press(t.products.save));
  expect(find(t.products.save)?.disabled).toBe(true);
  act(() => press(t.day.refresh));
  expect(read).toHaveBeenCalledTimes(1);
  act(() => root.render(null));
  await act(async () => resolve({ products: [wax] } as ProductList));
  expect(onProductsChanged).not.toHaveBeenCalled();
});

const words = simpleShopWords.pl;
const stockField = () =>
  [...controls].find((c) => c.onChangeText && c.accessibilityLabel === t.products.stockIn)!;

it('changes the number of pieces with − and +, and sends it only when it was changed', async () => {
  const { updateProduct } = mount([{ ...wax, stockQuantity: 1 }], wax.id);
  act(() => press(fill(t.products.changeFor, { name: wax.name })));
  expect(stockField().value).toBe('1');
  await act(async () => press(t.products.save));
  expect(updateProduct).toHaveBeenLastCalledWith(
    'org',
    'loc',
    'wax',
    expect.not.objectContaining({ stockQuantity: expect.anything() }),
  );
  act(() => press(fill(t.products.changeFor, { name: wax.name })));
  act(() => press(words.fewer));
  expect(stockField().value).toBe('0');
  expect(find(words.fewer)?.disabled).toBe(true);
  act(() => press(words.moreStock));
  act(() => press(words.moreStock));
  await act(async () => press(t.products.save));
  expect(updateProduct).toHaveBeenLastCalledWith(
    'org',
    'loc',
    'wax',
    expect.objectContaining({ stockQuantity: 2 }),
  );
});

it('starts counting a product that was not counted and does not go past the limit', () => {
  mount([{ ...wax, stockQuantity: null }], wax.id);
  act(() => press(fill(t.products.changeFor, { name: wax.name })));
  expect(stockField().value).toBe('');
  expect(find(words.fewer)?.disabled).toBe(true);
  act(() => press(words.moreStock));
  expect(stockField().value).toBe('1');
  act(() => stockField().onChangeText!('100000'));
  expect(find(words.moreStock)?.disabled).toBe(true);
  act(() => stockField().onChangeText!('12a'));
  expect(find(t.products.save)?.disabled).toBe(true);
});
