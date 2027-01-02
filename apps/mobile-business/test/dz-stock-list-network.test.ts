import { simpleShopWords } from '../src/screens/simpleShopWords';
import {
  createElement,
  Children,
  isValidElement,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError, type BusinessApi, type Product } from '../src/api';
import { ProductListSection } from '../src/screens/ProductListSection';
import { shareCsv } from '../src/share';
import { StockToolsSection } from '../src/screens/StockToolsSection';
import { pl } from '../src/locales/pl';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useEffect: vi.fn(),
  useMemo: (fn: () => unknown) => fn(),
  useDeferredValue: (v: unknown) => v,
  useRef: vi.fn(),
  useState: vi.fn(),
}));
vi.mock('../src/formDrafts', () => ({
  useFormDraft: (_key: string, initial: unknown) => useState(initial),
}));
vi.mock('../src/screens/ProductSalesSection', () => ({ invalidateSaleStock: vi.fn() }));

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

type Control = {
  onToggle?: (id: string | null) => void;
  testID?: string;
  label?: string;
  a11yLabel?: string;
  accessibilityLabel?: string;
  children?: ReactNode;
  primary?: ReactNode;
  disabled?: boolean;
  onPress?: () => void;
  onChangeText?: (s: string) => void;
};
function controls(node: ReactNode): Control[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement<Control>(child)
      ? [child.props, ...controls(child.props.primary), ...controls(child.props.children)]
      : [],
  );
}

// Shallow render with independent hook storage for each component, including row locks.
function mount(render: () => ReactNode) {
  const state: unknown[] = [];
  const refs: { current: unknown }[] = [];
  const effects: { deps?: React.DependencyList; cleanup: ReturnType<React.EffectCallback> }[] = [];
  return () => {
    let i = 0,
      r = 0,
      e = 0;
    vi.mocked(useState).mockImplementation((initial?: unknown): [unknown, (v: unknown) => void] => {
      const slot = i++;
      if (slot === state.length) state.push(initial);
      return [
        state[slot],
        (v) => {
          state[slot] = typeof v === 'function' ? v(state[slot]) : v;
        },
      ];
    });
    vi.mocked(useRef).mockImplementation((value: unknown) => (refs[r++] ??= { current: value }));
    vi.mocked(useEffect).mockImplementation((fn, deps) => {
      const index = e++;
      const prev = effects[index];
      if (prev && deps?.every((d, k) => d === prev.deps?.[k])) return;
      prev?.cleanup?.();
      effects[index] = { deps, cleanup: fn() };
    });
    const tree = render();
    const items = controls(tree);
    return {
      items,
      find: (label: string) =>
        items.find((c) => c.label === label || c.accessibilityLabel === label),
    };
  };
}
vi.mock('../src/share', () => ({ shareCsv: vi.fn() }));

const words = simpleShopWords.pl;
const p = pl.products;
const historyCsv = pl.reports.stockHistoryCsv + ' · ' + pl.reports.last30;
const flush = () => vi.advanceTimersByTimeAsync(0);
const timeout = () => vi.advanceTimersByTimeAsync(31000);
const hang = () => new Promise<never>(() => {});

function setup(role: 'staff' | 'owner' = 'owner') {
  vi.useFakeTimers();
  const api = {
    writeOffProduct: vi.fn(),
    restockProduct: vi.fn(),
    removeProduct: vi.fn(),
    updateProduct: vi.fn(),
    products: vi.fn(),
    stockHistory: vi.fn(),
    stockCsv: vi.fn(),
    location: vi.fn().mockResolvedValue({ timezone: 'Europe/Warsaw' }),
    stockHistoryCsv: vi.fn(),
    permissions: vi.fn(),
  };
  const wax: Product = {
    id: 'a',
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
  const products = [wax, { ...wax, id: 'b', name: 'Oil' }];
  const onReload = vi.fn().mockResolvedValue(undefined);
  const onProductsChanged = vi.fn();
  let expandedId: string | null = null;
  const render = mount(() => {
    const list = ProductListSection({
      api: api as unknown as BusinessApi,
      t: pl,
      expandedId,
      onSelect: (id) => {
        expandedId = id;
      },
      locale: 'pl',
      salon: {
        orgId: 'org',
        locationId: 'loc',
        city: '',
        orgName: 'Org',
        locationName: 'Salon',
        currency: 'PLN',
        role,
      },
      inventory: { products, sold30Days: [], reserved: [] },
      loadFailed: false,
      onReload,
      onProductsChanged,
      header: createElement('div'),
    }) as React.ReactElement<{
      ListHeaderComponent: ReactNode;
      ListFooterComponent: ReactNode;
      renderItem: (args: { item: Product }) => ReactNode;
    }>;
    return [
      list.props.ListHeaderComponent,
      list.props.ListFooterComponent,
      ...products.map((item) => list.props.renderItem({ item })),
    ];
  });
  const tools = mount(() =>
    StockToolsSection({
      api: api as unknown as BusinessApi,
      t: pl,
      locale: 'pl',
      salon: {
        orgId: 'org',
        locationId: 'loc',
        city: '',
        orgName: 'Org',
        locationName: 'Salon',
        currency: 'PLN',
        role,
      },
      inventory: { products, sold30Days: [], reserved: [] },
      onProductsChanged,
    }),
  );
  const select = (id: string | null) => render().items.find((c) => c.onToggle)!.onToggle!(id);
  const press = (s: string) => render().find(s)!.onPress!();
  const has = (text: string) => render().items.some((c) => c.children === text);
  if (role === 'owner') select('a');
  return { api, onReload, onProductsChanged, render, tools, press, select, has, wax };
}

it.each([
  [words.writeOff, p.writeOffAdd, 'writeOffProduct', 3],
  [words.receive, p.restockAdd, 'restockProduct', 7],
] as const)(
  'checks a lost %s before allowing another write',
  async (open, save, method, stockQuantity) => {
    const { api, press, render, wax, onProductsChanged } = setup();
    api[method].mockRejectedValue(new Error());
    api.products
      .mockRejectedValueOnce(new Error())
      .mockResolvedValue({ products: [{ ...wax, stockQuantity }] });
    press(open);
    render().items.find((c) => c.accessibilityLabel?.includes('Wax') && c.onChangeText)!
      .onChangeText!('2');
    press(save);
    await flush();
    expect(render().find(save)?.disabled).toBe(true);
    press(pl.day.refresh);
    await flush();
    expect(render().find(save)?.disabled).toBe(true);
    expect(render().items.some((c) => c.children === pl.error.network)).toBe(true);
    const check = render().find(pl.day.refresh)!.onPress!;
    check();
    check();
    await flush();
    expect(api.products).toHaveBeenCalledTimes(2);
    expect(onProductsChanged).toHaveBeenCalledWith([{ ...wax, stockQuantity }]);
    expect(render().items.find((item) => item.label === save && !item.a11yLabel)).toBeUndefined();
    expect(api[method]).toHaveBeenCalledTimes(1);
  },
);

it.each([
  [p.remove, p.removeYes, 'removeProduct'],
  [p.change, p.save, 'updateProduct'],
] as const)('verifies a stalled %s without replay', async (open, save, method) => {
  const { api, press, render, wax } = setup();
  api[method].mockImplementation(hang);
  api.products.mockResolvedValue({ products: open === p.remove ? [] : [{ ...wax, name: 'New' }] });
  if (open === p.remove) press(pl.navigation.more);
  press(open);
  if (open === p.change) render().find(p.name)!.onChangeText!('New');
  press(save);
  await timeout();
  expect(render().find(save)?.disabled).toBe(true);
  press(pl.day.refresh);
  await flush();
  expect(render().find(save)).toBeUndefined();
  expect(api[method]).toHaveBeenCalledTimes(1);
});

it('does not treat a 401 as a lost write or a failed reload as a failed write', async () => {
  const { api, press, render, onReload, has } = setup();
  api.removeProduct
    .mockRejectedValueOnce(new ApiError(401, 'expired'))
    .mockResolvedValue(undefined);
  press(pl.navigation.more);
  press(p.remove);
  press(p.removeYes);
  await flush();
  expect(has(pl.error.generic)).toBe(true);
  expect(render().find(pl.day.refresh)).toBeUndefined();
  onReload.mockRejectedValue(new Error());
  press(p.removeYes);
  await flush();
  expect(render().find(p.removeYes)).toBeUndefined();
  expect(has(pl.error.network)).toBe(true);
  expect(onReload).toHaveBeenCalledTimes(1);
});

it.each(['location', 'stockHistoryCsv', 'stockCsv'] as const)(
  'releases %s on timeout and shares only the retry',
  async (method) => {
    const { api, tools: render } = setup();
    const press = (label: string) => render().find(label)!.onPress!();
    const has = (text: string) => render().items.some((c) => c.children === text);
    api[method].mockImplementationOnce(hang);
    press(pl.navigation.more + ' ▸');
    const label = method === 'stockCsv' ? p.stockCsv : historyCsv;
    const start = render().find(label)!.onPress!;
    start();
    start();
    await flush();
    expect(api[method]).toHaveBeenCalledTimes(1);
    expect(render().find(label)?.disabled).toBe(true);
    await timeout();
    expect(has(pl.error.network)).toBe(true);
    expect(render().find(label)?.disabled).toBe(false);
    press(label);
    await flush();
    expect(shareCsv).toHaveBeenCalledTimes(1);
    expect(has(pl.error.network)).toBe(false);
  },
);

it('ignores late history on close and when switching products', async () => {
  const { api, press, render, select, has } = setup();
  const first = Promise.withResolvers<unknown>(),
    second = Promise.withResolvers<unknown>();
  api.stockHistory
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise)
    .mockResolvedValue({ movements: [] });
  const open = render().find(words.history)!.onPress!;
  open();
  open();
  expect(api.stockHistory).toHaveBeenCalledTimes(1);
  press(words.history);
  first.resolve({ movements: [] });
  await flush();
  expect(render().items.some((c) => c.testID === 'stock-history')).toBe(false);
  press(words.history);
  select('b');
  press(words.history);
  await flush();
  second.resolve({ movements: [] });
  await flush();
  expect(has(p.historyEmpty)).toBe(true);
});

it('retries stalled history and keeps existing movements when refresh fails', async () => {
  const { api, press, has, render } = setup();
  api.stockHistory
    .mockImplementationOnce(hang)
    .mockResolvedValueOnce({
      movements: [{ id: 'one', kind: 'delivery', change: 2, quantityAfter: 5, note: 'Delivery' }],
    })
    .mockRejectedValue(new Error());
  press(words.history);
  await timeout();
  expect(has(pl.error.network)).toBe(true);
  press(pl.retry);
  await flush();
  press(pl.navigation.more);
  press(p.stopSelling);
  await flush();
  expect(has(pl.error.network)).toBe(true);
  expect(render().items.some((c) => String(c.children).endsWith('Delivery'))).toBe(true);
  expect(api.updateProduct).toHaveBeenCalledTimes(1);
});

it('fails closed on a stalled staff permission check and retries without stale access', async () => {
  const { api, tools: render } = setup('staff');
  const press = (label: string) => render().find(label)!.onPress!();
  api.permissions
    .mockResolvedValueOnce({ me: { permissions: { viewReports: true } } })
    .mockImplementationOnce(hang)
    .mockResolvedValue({ me: { permissions: { viewReports: false } } });
  press(pl.navigation.more + ' ▸');
  render();
  await flush();
  expect(render().find(historyCsv)).toBeDefined();
  press(pl.navigation.more + ' ▾');
  press(pl.navigation.more + ' ▸');
  render();
  await timeout();
  expect(render().find(historyCsv)).toBeUndefined();
  press(pl.retry);
  render();
  await flush();
  expect(api.permissions).toHaveBeenCalledTimes(3);
  expect(render().find(historyCsv)).toBeUndefined();
});

it.each([
  [words.writeOff, p.writeOffAdd, 'writeOffProduct'],
  [words.receive, p.restockAdd, 'restockProduct'],
] as const)(
  'keeps the %s key across a lost response and renews it for the next action',
  async (open, save, method) => {
    const { api, press, render, wax } = setup();
    api[method].mockRejectedValueOnce(new Error()).mockResolvedValue(wax);
    api.products.mockResolvedValue({ products: [wax] });
    const start = () => {
      press(open);
      render().items.find((c) => c.accessibilityLabel?.includes('Wax') && c.onChangeText)!
        .onChangeText!('2');
      press(save);
    };
    start();
    await flush();
    press(pl.day.refresh);
    await flush();
    press(save);
    await flush();
    start();
    await flush();
    const keys = api[method].mock.calls.map((call) => call.at(-1));
    expect(keys).toHaveLength(3);
    expect(keys[0]).toMatch(/^stock-/);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  },
);
