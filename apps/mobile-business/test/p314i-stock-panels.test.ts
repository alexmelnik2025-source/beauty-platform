import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import type { BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { ShopStockPanel } from '../src/screens/ShopStockPanel';
import { supplierOptions } from '../src/screens/DeliverySupplierPicker';
import { stockWords } from '../../shared/shopStockWords';
import type { SalonChoice } from '../src/screens/SalonsScreen';

type Control = {
  label?: string;
  children?: ReactNode;
  onPress?: () => unknown;
};
const controls = new Set<Control>();
function control(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return null;
}
function container({ children }: Control) {
  return children;
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  View: container,
  Text: control,
}));
vi.mock('../src/ui', async () => ({
  ...(await vi.importActual<object>('../src/ui')),
  Button: control,
  ErrorText: control,
}));
vi.mock('../src/screens/ProductSalesSection', () => ({ invalidateSaleStock: vi.fn() }));
vi.mock('../src/FormScrollView', () => ({ FormCard: container }));
const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot({
    nodeType: 11,
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const t = DICTIONARIES.en;
it('keeps one All option and no blank supplier rows when a list is incomplete', () => {
  const all = t.products.supplierAll;
  expect(supplierOptions(['', '  ', 'Lab', 'Lab'], all, '')).toEqual([
    { value: '', label: all },
    { value: 'Lab', label: 'Lab' },
  ]);
  expect(supplierOptions([], all, 'zzz')).toEqual([]);
});

const w = stockWords.en;
const stock = {
  version: 'v1',
  stockQuantity: null,
  free: null,
  held: 0,
  pending: null,
  canAssign: false,
  lots: [],
  priceGrosze: 2500,
  compareAtPriceGrosze: null,
};
const button = (label: string) => [...controls].find((c) => c.label === label)?.onPress;
it.each([
  null,
  { ...stock, lots: undefined },
  { ...stock, lots: [null] },
  { ...stock, version: '' },
])('offers a read retry after incomplete stock %# and ignores a double tap', async (response) => {
  const shopStock = vi.fn().mockResolvedValueOnce(response).mockResolvedValue(stock);
  await renderPanel(shopStock);
  const open = button(w.title)!;
  await act(async () => {
    await Promise.all([open(), open()]);
  });
  expect(shopStock).toHaveBeenCalledTimes(1);
  expect(button(t.retry)).toBeDefined();
  await act(async () => {
    await button(t.retry)!();
  });
  expect(shopStock).toHaveBeenLastCalledWith('org', 'loc', 'p', undefined);
  expect([...controls].some((c) => c.children === w.untracked)).toBe(true);
});

async function renderPanel(shopStock: ReturnType<typeof vi.fn>) {
  await act(async () =>
    root.render(
      createElement(ShopStockPanel, {
        api: { shopStock } as unknown as BusinessApi,
        salon: { orgId: 'org', locationId: 'loc', currency: 'PLN' } as SalonChoice,
        productId: 'p',
        t,
        locale: 'en',
        onReload: vi.fn(),
      }),
    ),
  );
}

it('keeps the successful retry visible when the timed-out read arrives late', async () => {
  vi.useFakeTimers();
  let resolve!: (value: typeof stock) => void;
  const late = new Promise<typeof stock>((done) => {
    resolve = done;
  });
  const shopStock = vi.fn().mockReturnValueOnce(late).mockResolvedValue(stock);
  await renderPanel(shopStock);
  act(() => {
    void button(w.title)!();
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(30001);
  });
  await act(async () => {
    await button(t.retry)!();
  });
  await act(async () => {
    resolve({ ...stock, canAssign: true });
  });
  expect([...controls].some((c) => c.children === w.untracked)).toBe(true);
});
