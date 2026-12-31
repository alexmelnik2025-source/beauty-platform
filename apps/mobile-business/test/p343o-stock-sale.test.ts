import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React, { act, createElement as h, useLayoutEffect, type ReactNode } from 'react';
import { ApiError, BusinessApi, type CounterProduct, type CounterSale } from '../src/api';
import { visitMoney } from '../src/checkout';
import { DICTIONARIES, fill } from '../src/i18n';
import { CounterSaleScreen } from '../src/screens/CounterSaleScreen';
import { counterSaleWords } from '../src/screens/counterSaleWords';
import { invalidateSaleStock } from '../src/screens/ProductSalesSection';
import { ToHandSection } from '../src/screens/ToHandSection';

type Control = {
  label?: string;
  accessibilityLabel?: string;
  a11yLabel?: string;
  children?: ReactNode;
  disabled?: boolean;
  onPress?: () => void;
  onYes?: () => void;
  onCancel?: () => void;
};
const screen = React.createContext(new Set<Control>());
function control(props: Control) {
  const controls = React.useContext(screen);
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [controls, props]);
  return null;
}
function group({ children }: Control) {
  return children;
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  View: group,
  Text: control,
  TextInput: control,
}));
vi.mock('../src/ui', async () => ({
  ...(await vi.importActual<object>('../src/ui')),
  Button: control,
  Pressable: control,
  Card: group,
  Heading: control,
  ErrorText: control,
}));
vi.mock('../src/screens/VisitActionLayout', () => ({
  VisitActionLayout: ({
    children,
    action,
    error,
  }: Control & { action: ReactNode; error: ReactNode }) =>
    h(React.Fragment, null, children, error, action),
}));
vi.mock('../src/screens/VisitCards', () => ({ VisitCorrectionDialog: control }));
vi.mock('../src/screens/SaleProductRow', () => ({ ProductPhoto: () => null }));
vi.mock('../src/screens/OrderSheet', () => ({ HandoverSheet: control, orderTime: () => '' }));
vi.mock('../src/screens/ProductSalesSection', () => ({ invalidateSaleStock: vi.fn() }));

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
  vi.clearAllMocks();
});

const salon = {
  orgId: 'org',
  locationId: 'loc',
  orgName: 'Studio',
  locationName: 'Main',
  city: 'Warsaw',
  currency: 'PLN',
  role: 'staff',
} as const;
const t = DICTIONARIES.en;
const w = counterSaleWords.en;
const common = { salon, t, locale: 'en', timeZone: 'Europe/Warsaw' } as const;
const product: CounterProduct = {
  id: 'wax',
  name: 'Wax',
  priceGrosze: 1200,
  available: 1,
  barcode: null,
  catalogProductId: null,
};
const more = fill(w.more, { name: product.name });
const amount = visitMoney(product.priceGrosze, 'PLN', 'en', true);
const next = fill(w.next, { n: '1', amount });
const submit = fill(w.addToBill, { amount });
const receipt: CounterSale = {
  id: null,
  appointmentId: 'visit',
  totalGrosze: 1200,
  paymentMethod: null,
  sellerName: 'Sam',
  lines: [
    { saleId: 'line', productId: 'wax', name: 'Wax', quantity: 1, totalGrosze: 1200, remaining: 0 },
  ],
};

function counter(staffName = 'Sam', available: number | null = 1) {
  const controls = new Set<Control>();
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const read = vi.spyOn(api, 'counterProducts').mockResolvedValue([{ ...product, available }]);
  const sell = vi.spyOn(api, 'sellOverCounter').mockResolvedValue(receipt);
  const button = (label: string) =>
    [...controls].find((c) => (c.accessibilityLabel ?? c.a11yLabel ?? c.label) === label);
  async function press(label: string) {
    const target = button(label);
    expect(target?.onPress, label).toBeDefined();
    expect(target?.disabled).toBeFalsy();
    await act(async () => {
      target!.onPress!();
    });
  }
  const wrap = (node: ReactNode) => h(screen.Provider, { value: controls }, node);
  const view = wrap(
    h(CounterSaleScreen, {
      ...common,
      api,
      mayFindClients: false,
      onBack: vi.fn(),
      buyer: { kind: 'visit', appointmentId: 'visit', name: 'Kim', staffName, onBill: true },
    }),
  );
  return {
    api,
    read,
    sell,
    button,
    press,
    wrap,
    view,
    controls,
    texts: () => [...controls].map((c) => c.children),
    async checkout() {
      await press(more);
      await press(next);
    },
  };
}
async function render(...views: ReactNode[]) {
  await act(async () => root.render(h(React.Fragment, null, ...views)));
}

it('shows zero after selling the last piece and makes the returned piece selectable again', async () => {
  const c = counter();
  const remove = vi
    .spyOn(c.api, 'removeProductSale')
    .mockResolvedValue({ sales: [], totalGrosze: 0 });
  await render(c.view);
  await c.checkout();
  await c.press(submit);
  expect(c.sell).toHaveBeenCalledWith(
    'org',
    'loc',
    {
      appointmentId: 'visit',
      paymentMethod: null,
      items: [{ productId: 'wax', unitPriceGrosze: 1200, quantity: 1, available: 1 }],
    },
    expect.any(String),
  );
  expect(c.texts()).toContain(fill(w.remaining, { n: '0' }));
  expect(invalidateSaleStock).toHaveBeenCalledWith(salon, true);
  await c.press(w.cancel);
  expect(remove).not.toHaveBeenCalled();
  await act(async () => {
    [...c.controls].find((c) => c.onYes)!.onYes!();
  });
  expect(remove).toHaveBeenCalledWith('org', 'loc', 'visit', 'line');
  expect(invalidateSaleStock).toHaveBeenCalledTimes(2);
  expect(c.texts()).toContain(w.cancelled);
  await c.press(w.again);
  expect(c.read).toHaveBeenCalledTimes(2);
  expect(c.button(next)).toBeUndefined();
  await c.press(more);
  expect(c.button(more)?.disabled).toBe(true);
  expect(c.button(next)).toBeDefined();
});

it('blocks a zero stock sale until cancellation releases the reserved piece', async () => {
  const c = counter('Sam', 0);
  await render(c.view);
  expect(c.button(more)?.disabled).toBe(true);
  expect(c.button(next)).toBeUndefined();
  const row = {
    id: 'reservation',
    productId: 'wax',
    name: 'Wax',
    quantity: 1,
    unitPriceGrosze: 1200,
    totalGrosze: 1200,
    photoId: null,
    createdAt: '2026-12-31T08:20:00Z',
    saleId: null,
    productActive: true,
  };
  vi.spyOn(c.api, 'visitReservations').mockResolvedValue({
    reservations: [{ ...row, status: 'reserved' }],
    toHandGrosze: 1200,
  });
  const cancel = vi
    .spyOn(c.api, 'reservationAction')
    .mockResolvedValue({ reservations: [{ ...row, status: 'cancelled' }], toHandGrosze: 0 });
  await render(
    c.wrap(
      h(ToHandSection, {
        ...common,
        api: c.api,
        appointmentId: 'visit',
        visit: {
          date: '2026-12-31',
          time: '10:00',
          customer: null,
          staff: { id: 's', displayName: 'Sam' },
        },
        canChange: true,
        completed: false,
        onHanded: vi.fn(),
      }),
    ),
  );
  await c.press(fill(t.products.toHandCancelFor, { name: 'Wax' }));
  await act(async () => {
    [...c.controls].find((item) => item.onCancel)!.onCancel!();
  });
  expect(cancel).toHaveBeenCalledWith('org', 'loc', 'visit', 'reservation', 'cancel');
  expect(invalidateSaleStock).toHaveBeenCalledWith(salon, false);
  expect(c.sell).not.toHaveBeenCalled();
  c.read.mockResolvedValue([product]);
  await render(c.view);
  await c.press(more);
  expect(c.button(next)).toBeDefined();
});

it('sells untracked stock without displaying a false zero on the receipt', async () => {
  const c = counter('Sam', null);
  c.sell.mockResolvedValue({
    ...receipt,
    lines: receipt.lines.map((line) => ({ ...line, remaining: null })),
  });
  await render(c.view);
  await c.checkout();
  await c.press(submit);
  expect(c.sell.mock.calls[0]?.[2].items).toMatchObject([{ available: null, quantity: 1 }]);
  expect(c.texts()).toContain('Wax');
  expect(c.texts()).not.toContain(fill(w.remaining, { n: '0' }));
  expect(c.button(w.again)).toBeDefined();
});

it.each(['OUT_OF_STOCK', 'STOCK_CHANGED'])(
  'clears only the losing specialist’s stale cart after %s',
  async (code) => {
    const first = counter();
    const second = counter('Alex');
    await render(first.view, second.view);
    await first.checkout();
    await second.checkout();
    await first.press(submit);
    second.sell.mockRejectedValue(new ApiError(409, code, code));
    second.read.mockResolvedValue([{ ...product, available: 0 }]);
    await second.press(submit);
    expect(first.sell).toHaveBeenCalledTimes(1);
    expect(second.sell).toHaveBeenCalledTimes(1);
    expect(second.sell.mock.calls[0]?.[3]).not.toBe(first.sell.mock.calls[0]?.[3]);
    expect(second.read).toHaveBeenCalledTimes(2);
    expect(second.texts()).toContain(w.changed);
    expect(second.button(more)?.disabled).toBe(true);
    expect(second.button(fill(w.less, { name: 'Wax' }))).toBeUndefined();
    expect(second.button(next)).toBeUndefined();
    expect(second.button(w.repeat)).toBeUndefined();
    expect(first.button(w.again)).toBeDefined();
    expect(invalidateSaleStock).toHaveBeenCalledTimes(1);
  },
);

it('cancels a paid sale by receipt and reloads all three pieces for the next sale', async () => {
  const c = counter('Sam', 3);
  c.sell.mockResolvedValue({
    ...receipt,
    id: 'paid',
    paymentMethod: 'cash',
    lines: receipt.lines.map((line) => ({ ...line, remaining: 2 })),
  });
  const cancel = vi.spyOn(c.api, 'cancelCounterSale').mockResolvedValue({ id: 'paid' });
  await render(c.view);
  await c.checkout();
  await c.press(t.visit.paymentMethods.cash);
  await c.press(fill(w.sell, { amount }));
  expect(c.sell.mock.calls[0]?.[2]).toMatchObject({
    paymentMethod: 'cash',
    items: [{ productId: 'wax', quantity: 1, available: 3 }],
  });
  expect(c.texts()).toContain(fill(w.remaining, { n: '2' }));
  await c.press(w.cancel);
  await act(async () => {
    [...c.controls].find((item) => item.onYes)!.onYes!();
  });
  expect(cancel).toHaveBeenCalledWith('org', 'loc', 'paid');
  await c.press(w.again);
  expect(c.read).toHaveBeenCalledTimes(2);
  await c.press(more);
  await c.press(more);
  await c.press(more);
  expect(c.button(more)?.disabled).toBe(true);
});
