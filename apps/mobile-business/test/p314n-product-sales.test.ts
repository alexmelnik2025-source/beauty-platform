import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import type { BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { ProductSalesSection } from '../src/screens/ProductSalesSection';
import type { SalonChoice } from '../src/screens/SalonsScreen';

type Control = {
  children?: ReactNode;
  label?: string;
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
  Text: () => null,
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
vi.mock('../src/ui', () => ({ colors: {}, Button: control, ErrorText: () => null }));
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
it('keeps the previous total and controls out of the next visit while loading', async () => {
  const { show, productSales } = visit();
  await show('a');
  let finish!: () => void;
  productSales.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = () => resolve(empty);
    }),
  );
  const total = await show('b');
  expect(total).not.toHaveBeenCalled();
  expect(button(t.products.removeSale)).toBeUndefined();
  await act(async () => finish());
  expect(total.mock.calls).toEqual([[0]]);
});
it('allows removal in the next visit after a late delete response', async () => {
  const { show, removeProductSale } = visit();
  let finish!: () => void;
  removeProductSale.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = () => resolve(empty);
    }),
  );
  await show('a');
  await act(async () => {
    button(t.products.removeSale)!.onPress!();
  });
  const total = await show('b');
  await act(async () => finish());
  expect(total).toHaveBeenLastCalledWith(500);
  expect(button(t.products.removeSale)?.disabled).toBe(false);
});
it.each([empty, sold])(
  'rejects a total inconsistent with the sales and retries the read (%#)',
  async (reply) => {
    const { show, productSales } = visit();
    productSales.mockResolvedValueOnce({ ...reply, totalGrosze: 123 }).mockResolvedValue(reply);
    const total = await show('a');
    expect(total).not.toHaveBeenCalled();
    await act(async () => {
      button(t.retry)!.onPress!();
    });
    expect(total.mock.calls).toEqual([[reply.totalGrosze]]);
  },
);
