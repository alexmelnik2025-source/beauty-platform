import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import type { BusinessApi } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { ProductSalesSection } from '../src/screens/ProductSalesSection';
import type { SalonChoice } from '../src/screens/SalonsScreen';

type Control = {
  children?: ReactNode;
  credit?: { saleStaffId: string | null };
  onSelect?: (id: string | null) => void;
  label?: string;
  a11yLabel?: string;
  style?: { flexWrap?: string; minWidth?: number; flexShrink?: number };
  numberOfLines?: number;
  busy?: boolean;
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
vi.mock('../src/screens/OrderSheet', () => ({ SaleCredit: control }));
const sold = {
  sales: [
    {
      id: 'one',
      saleStaffId: 'old',
      saleStaffName: 'Ada',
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
  const authed = vi.fn();
  const api = {
    productSales,
    authed,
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
  return { show, productSales, authed };
}
const row = sold.sales[0]!;
it('keeps the full remove label and allows wrapping for 320px and 200% text', async () => {
  const { show, productSales } = visit();
  const name = 'Long product name '.repeat(12);
  productSales.mockResolvedValueOnce({ ...sold, sales: [{ ...row, name, saleStaffId: null }] });
  await show('a');
  expect(button(t.products.removeSale)?.a11yLabel).toBe(fill(t.products.removeSaleFor, { name }));
  expect([...controls].some((c) => c.style?.flexWrap === 'wrap')).toBe(true);
  const title = [...controls].find((c) => c.style?.minWidth === 0 && c.style.flexShrink === 1);
  expect(title).toBeDefined();
  expect(title?.numberOfLines).toBeUndefined();
});
const seller = () => [...controls].find((c) => c.credit);
const unassigned = { ...sold, sales: [{ ...row, saleStaffId: null, saleStaffName: null }] };
const path = '/v1/organizations/org/locations/loc/appointments/a/products/one';

it.each([
  { saleStaffId: ' ' },
  { saleStaffName: {} },
  { saleStaffName: undefined },
  { saleStaffName: null },
])('rejects invalid seller data %# and accepts a retry without a seller', async (fields) => {
  const { show, productSales } = visit();
  productSales
    .mockResolvedValueOnce({ ...sold, sales: [{ ...row, ...fields }] })
    .mockResolvedValue(unassigned);
  const total = await show('a');
  expect(total).not.toHaveBeenCalled();
  expect(seller()).toBeUndefined();
  await act(async () => {
    button(t.retry)!.onPress!();
  });
  expect(seller()?.credit?.saleStaffId).toBeNull();
  expect(total.mock.calls).toEqual([[500]]);
});

it.each([new Error('lost'), sold, { ...sold, sales: [{ ...row, saleStaffName: undefined }] }])(
  'reconciles an uncertain seller change %# without repeating the PATCH',
  async (reply) => {
    const { show, productSales, authed } = visit();
    productSales.mockResolvedValueOnce(sold).mockResolvedValue(unassigned);
    if (reply instanceof Error) authed.mockRejectedValueOnce(reply);
    else authed.mockResolvedValueOnce(reply);
    await show('a');
    const select = seller()!.onSelect!;
    await act(async () => {
      select(null);
      select(null);
    });
    expect(authed.mock.calls).toEqual([['PATCH', path, { saleStaffId: null }]]);
    expect(productSales).toHaveBeenCalledTimes(2);
    expect(seller()?.credit?.saleStaffId).toBeNull();
  },
);

it('does not replace another visit with a late seller response', async () => {
  const { show, authed, productSales } = visit();
  let finish!: () => void;
  authed.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = () => resolve(unassigned);
    }),
  );
  const total = await show('a');
  await act(async () => {
    seller()!.onSelect!(null);
  });
  expect(seller()?.busy).toBe(true);
  productSales.mockResolvedValue(empty);
  const next = await show('b');
  await act(async () => finish());
  expect(seller()).toBeUndefined();
  expect(total.mock.calls).toEqual([[500]]);
  expect(next.mock.calls).toEqual([[0]]);
});

it('retries only the read and confirms the seller on the requested row', async () => {
  const { show, productSales, authed } = visit();
  productSales
    .mockResolvedValueOnce(sold)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({
      sales: [
        { ...row, id: 'other' },
        { ...row, saleStaffId: 'new', saleStaffName: 'Eva' },
      ],
      totalGrosze: 1000,
    });
  authed.mockRejectedValueOnce(new Error('lost'));
  const total = await show('a');
  await act(async () => {
    seller()!.onSelect!('new');
  });
  expect(seller()).toBeUndefined();
  expect(total.mock.calls).toEqual([[500]]);
  await act(async () => {
    button(t.retry)!.onPress!();
  });
  expect(authed.mock.calls).toEqual([['PATCH', path, { saleStaffId: 'new' }]]);
  expect([...controls].map((c) => c.credit?.saleStaffId).filter(Boolean)).toEqual(['old', 'new']);
  expect(total.mock.calls).toEqual([[500], [1000]]);
});
