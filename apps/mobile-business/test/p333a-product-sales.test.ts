import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import type { BusinessApi } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { ProductSalesSection } from '../src/screens/ProductSalesSection';
import type { SalonChoice } from '../src/screens/SalonsScreen';

type Control = {
  children?: ReactNode;
  label?: string;
  a11yLabel?: string;
  style?: { flexWrap?: string; minWidth?: number; flexShrink?: number };
  numberOfLines?: number;
  disabled?: boolean;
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
  return props.children;
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  View: control,
  Text: (props: Control) => control({ ...props, children: undefined }),
}));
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
  vi.unstubAllGlobals();
});
const t = DICTIONARIES.en;
vi.mock('../src/ui', () => ({
  colors: {},
  Button: control,
  ErrorText: (props: Control) => control({ ...props, children: undefined }),
}));
vi.mock('../src/screens/OrderSheet', () => ({ SaleCredit: () => null }));
const sold = {
  sales: [
    {
      id: 'one',
      productId: null,
      name: 'Wax',
      quantity: 1,
      unitPriceGrosze: 500,
      totalGrosze: 500,
    },
  ],
  totalGrosze: 500,
};
const empty = { sales: [], totalGrosze: 0 };
const button = (label: string) => [...controls].find((c) => c.label === label);
function visit() {
  const salon = { orgId: 'org', locationId: 'loc', currency: 'PLN', role: 'owner' } as SalonChoice;
  const productSales = vi.fn().mockResolvedValue(sold);
  const removeProductSale = vi.fn();
  const api = {
    productSales,
    removeProductSale,
    products: async () => ({ products: [], reserved: [], sold30Days: [] }),
  } as unknown as BusinessApi;
  const show = async (appointmentId: string, onTotal = vi.fn()) => {
    await act(async () =>
      root.render(
        createElement(ProductSalesSection, {
          api,
          t,
          salon,
          locale: 'en',
          appointmentId,
          onTotal,
          completed: true,
          canChange: true,
        }),
      ),
    );
    return onTotal;
  };
  return { show, productSales, removeProductSale };
}
const row = sold.sales[0]!;
const remove = () => button(t.products.removeSale)!;
it.each([
  { ...row, id: ' ' },
  { ...row, name: '' },
  { ...row, productId: undefined },
  { ...row, unitPriceGrosze: undefined },
  { ...row, quantity: 0, totalGrosze: 0 },
  { ...row, quantity: 2 },
  { ...row, unitPriceGrosze: -500, totalGrosze: -500 },
])('withholds invalid sale %# until a complete retry', async (invalid) => {
  const { show, productSales } = visit();
  productSales.mockResolvedValueOnce({ sales: [invalid], totalGrosze: invalid.totalGrosze });
  const total = await show('a');
  expect(total).not.toHaveBeenCalled();
  expect(remove()).toBeUndefined();
  await act(async () => {
    button(t.retry)!.onPress!();
  });
  expect(total.mock.calls).toEqual([[500]]);
});

it('rechecks a duplicate list after double remove and retries only the failed read', async () => {
  const { show, productSales, removeProductSale } = visit();
  productSales
    .mockResolvedValueOnce(sold)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue(empty);
  removeProductSale.mockResolvedValue({ sales: [row, row], totalGrosze: 1000 });
  const total = await show('a');
  const press = remove().onPress!;
  await act(async () => {
    press();
    press();
  });
  expect(total.mock.calls).toEqual([[500]]);
  await act(async () => {
    button(t.retry)!.onPress!();
  });
  expect(productSales).toHaveBeenCalledTimes(3);
  expect(removeProductSale.mock.calls).toEqual([['org', 'loc', 'a', 'one']]);
  expect(total.mock.calls).toEqual([[500], [0]]);
  expect(remove()).toBeUndefined();
});

it('allows a deliberate retry after a failed removal and ignores its late result after leaving', async () => {
  const { show, removeProductSale } = visit();
  let finish!: () => void;
  removeProductSale.mockRejectedValueOnce(new Error('offline')).mockReturnValueOnce(
    new Promise((resolve) => {
      finish = () => resolve(empty);
    }),
  );
  const total = await show('a');
  await act(async () => {
    remove().onPress!();
  });
  expect(remove().disabled).toBe(false);
  await act(async () => {
    remove().onPress!();
  });
  expect(remove().disabled).toBe(true);
  expect(removeProductSale).toHaveBeenCalledTimes(2);
  await act(async () => root.render(null));
  await act(async () => finish());
  expect(total.mock.calls).toEqual([[500]]);
});

it('keeps the full remove label and allows wrapping for 320px and 200% text', async () => {
  const { show, productSales } = visit();
  const name = 'Long product name '.repeat(12);
  productSales.mockResolvedValueOnce({ ...sold, sales: [{ ...row, name }] });
  await show('a');
  expect(remove().a11yLabel).toBe(fill(t.products.removeSaleFor, { name }));
  expect([...controls].some((c) => c.style?.flexWrap === 'wrap')).toBe(true);
  const title = [...controls].find((c) => c.style?.minWidth === 0 && c.style.flexShrink === 1);
  expect(title).toBeDefined();
  expect(title?.numberOfLines).toBeUndefined();
});
