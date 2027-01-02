import { act, createElement as h, useLayoutEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, BusinessApi, type CounterProduct, type CounterSale } from '../src/api';
import { createDraftStore, FormDrafts } from '../src/formDrafts';
import { DICTIONARIES, fill } from '../src/i18n';
import { CounterSaleScreen } from '../src/screens/CounterSaleScreen';
import { counterSaleWords } from '../src/screens/counterSaleWords';

type Control = {
  accessibilityLabel?: string;
  accessibilityRole?: string;
  accessibilityState?: { disabled?: boolean; busy?: boolean; selected?: boolean };
  role?: string;
  children?: ReactNode;
  disabled?: boolean;
  onPress?: () => void;
  onChangeText?: (text: string) => void;
};

// Keep the real Button (including its synchronous press lock) and checkout layout.
const controls = new Set<Control>();
function NativeControl(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return null;
}
function Group({ children }: Control) {
  return children;
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  useWindowDimensions: () => ({ width: 320, height: 640, fontScale: 2, scale: 1 }),
  PixelRatio: { getFontScale: () => 2 },
  View: Group,
  ScrollView: Group,
  Text: NativeControl,
  TextInput: NativeControl,
  Pressable: NativeControl,
  ActivityIndicator: () => null,
}));
vi.mock('../src/FormScrollView', () => ({ FormScrollView: Group }));
vi.mock('../src/screens/SaleProductRow', () => ({ ProductPhoto: () => null }));
vi.mock('../src/screens/VisitCards', () => ({}));
vi.mock('../src/screens/ProductSalesSection', () => ({ invalidateSaleStock: vi.fn() }));
vi.mock('../src/screens/HistoryScreen', () => ({
  LoadingSkeleton: () => null,
  withNetworkTimeout: (request: Promise<unknown>) => request,
}));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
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

const t = DICTIONARIES.pl;
const w = counterSaleWords.pl;
const salon = {
  orgId: 'org',
  locationId: 'loc',
  role: 'owner',
  currency: 'PLN',
  orgName: 'Org',
  locationName: 'Salon',
  city: 'Warsaw',
} as const;
const wax: CounterProduct = {
  id: 'wax',
  name: 'Wax',
  available: 2,
  priceGrosze: 999,
  barcode: null,
  catalogProductId: null,
};
const oil = { ...wax, id: 'oil', name: 'Oil', available: 1, priceGrosze: 3 };
const addWax = fill(w.more, { name: wax.name });
const addOil = fill(w.more, { name: oil.name });
const next = (n: string, amount: string) => fill(w.next, { n, amount });
const total = '20,01\u00a0zł';
const sellAll = fill(w.sell, { amount: total });
const card = t.visit.paymentMethods.card;
const receipt: CounterSale = {
  id: 'sale',
  appointmentId: null,
  sellerName: null,
  paymentMethod: 'card',
  totalGrosze: 2001,
  lines: [
    {
      saleId: 'a',
      productId: wax.id,
      name: wax.name,
      quantity: 2,
      totalGrosze: 1998,
      remaining: 0,
    },
    { saleId: 'b', productId: oil.id, name: oil.name, quantity: 1, totalGrosze: 3, remaining: 0 },
  ],
};

function button(label: string) {
  return [...controls].find(
    (c) => c.accessibilityRole === 'button' && c.accessibilityLabel === label,
  );
}
function press(label: string, taps = 1) {
  const target = button(label);
  if (!target?.onPress || target.disabled) throw new Error('Unavailable button: ' + label);
  const tap = target.onPress;
  return act(async () => {
    for (let i = 0; i < taps; i++) tap();
  });
}
function text(value: string) {
  return [...controls].find((c) => c.children === value);
}
async function open() {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  vi.spyOn(api, 'staff').mockResolvedValue([]);
  const read = vi.spyOn(api, 'counterProducts').mockResolvedValue([wax, oil]);
  const sell = vi.spyOn(api, 'sellOverCounter').mockResolvedValue(receipt);
  const store = createDraftStore();
  const render = (visible: boolean) =>
    act(async () =>
      root.render(
        h(FormDrafts, {
          store,
          children: visible
            ? h(CounterSaleScreen, {
                api,
                t,
                salon,
                locale: 'pl',
                timeZone: 'Europe/Warsaw',
                mayFindClients: false,
                onBack: vi.fn(),
              })
            : null,
        }),
      ),
    );
  await render(true);
  return { api, read, sell, render, store };
}

async function checkout() {
  await press(addWax);
  await press(addWax);
  await press(addOil);
  await press(next('3', total));
  expect(text('19,98\u00a0zł')).toBeDefined();
  expect(text('0,03\u00a0zł')).toBeDefined();
  expect(text(total)).toBeDefined();
  expect(button(sellAll)?.accessibilityState?.disabled).toBe(true);
  await press(card);
}

it('removes checkout when the last piece is taken out of the cart', async () => {
  const { sell } = await open();
  expect(text(w.search)).toBeDefined();
  await press(addOil);
  const proceed = next('1', '0,03\u00a0zł');
  expect(button(proceed)).toBeDefined();
  await press(fill(w.less, { name: oil.name }));
  const labels = [...controls]
    .filter((c) => c.accessibilityRole === 'button')
    .map((c) => c.accessibilityLabel);
  expect(labels.sort()).toEqual(['‹ ' + t.shop.title, 'Skanuj', addWax, addOil].sort());
  expect(button(addOil)?.accessibilityState?.disabled).toBe(false);
  expect(sell).not.toHaveBeenCalled();
});

it('blocks stale checkout on an incomplete refresh and keeps only available items after retry', async () => {
  const { read, sell } = await open();
  await checkout();
  sell.mockRejectedValueOnce(new ApiError(409, 'sold out', 'OUT_OF_STOCK'));
  read
    .mockResolvedValueOnce([wax, { ...oil, name: '' }])
    .mockResolvedValueOnce([wax, { ...oil, available: 0 }]);
  await press(sellAll);
  expect(text(w.changed)?.role).toBe('alert');
  expect(text(t.error.generic)?.role).toBe('alert');
  expect(button(next('3', total))).toBeUndefined();
  expect(button(sellAll)).toBeUndefined();
  await press(t.retry);
  expect(button(addOil)?.accessibilityState?.disabled).toBe(true);
  const amount = '19,98\u00a0zł';
  await press(next('2', amount));
  expect(text(oil.name)).toBeUndefined();
  expect(button(card)?.accessibilityState?.selected).toBe(true);
  sell.mockResolvedValueOnce({ ...receipt, totalGrosze: 1998, lines: receipt.lines.slice(0, 1) });
  await press(fill(w.sell, { amount }));
  expect(sell).toHaveBeenCalledTimes(2);
  expect(sell.mock.calls[1]![2]).toEqual({
    paymentMethod: 'card',
    saleStaffId: null,
    items: [{ productId: 'wax', quantity: 2, unitPriceGrosze: 999, available: 2 }],
  });
  expect(sell.mock.calls[1]![3]).not.toBe(sell.mock.calls[0]![3]);
  expect(text(fill(w.done, { amount }))?.role).toBe('heading');
});

it('retries a late network failure once with the original key and exact street sale after reopening', async () => {
  const { sell, render } = await open();
  await checkout();
  let fail!: () => void;
  sell.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        fail = () => reject(new Error('offline'));
      }),
  );
  await press(sellAll);
  expect(button(sellAll)?.accessibilityState?.busy).toBe(true);
  expect(sell).toHaveBeenCalledWith(
    'org',
    'loc',
    {
      paymentMethod: 'card',
      saleStaffId: null,
      items: [
        { productId: 'wax', quantity: 2, unitPriceGrosze: 999, available: 2 },
        { productId: 'oil', quantity: 1, unitPriceGrosze: 3, available: 1 },
      ],
    },
    expect.stringMatching(/^sale-.+/),
  );
  await render(false);
  await act(async () => fail());
  await render(true);
  expect(text(w.unconfirmed)?.role).toBe('alert');
  expect(sell).toHaveBeenCalledTimes(1);
  await press(w.repeat, 2);
  expect(sell).toHaveBeenCalledTimes(2);
  expect(sell.mock.calls[1]).toEqual(sell.mock.calls[0]);
  expect(text(fill(w.done, { amount: total }))?.role).toBe('heading');
  await render(false);
  await render(true);
  expect(button(w.repeat)).toBeUndefined();
  expect(button(addWax)).toBeDefined();
});

it('keeps the cart editable after a definite refusal and submits the corrected method once', async () => {
  const { sell } = await open();
  await checkout();
  sell.mockRejectedValueOnce(new ApiError(400, 'invalid payment method', 'VALIDATION_ERROR'));
  await press(sellAll);
  expect(text(t.error.generic)?.role).toBe('alert');
  expect(button(w.repeat)).toBeUndefined();
  expect(button(card)?.accessibilityState?.selected).toBe(true);
  await press(t.visit.paymentMethods.cash);
  expect(text(t.error.generic)).toBeUndefined();
  sell.mockResolvedValueOnce({ ...receipt, paymentMethod: 'cash' });
  await press(sellAll, 2);
  expect(sell).toHaveBeenCalledTimes(2);
  const [, , original, key] = sell.mock.calls[0]!;
  expect(sell.mock.calls[1]![2]).toEqual({ ...original, paymentMethod: 'cash' });
  expect(sell.mock.calls[1]![3]).not.toBe(key);
  expect(text(fill(w.done, { amount: total }))?.role).toBe('heading');
});

function typeCode(value: string) {
  const field = [...controls].find((c) => c.accessibilityLabel === t.checkout.code);
  if (!field?.onChangeText) throw new Error('Missing voucher field');
  return act(async () => field.onChangeText!(value));
}

it('N102 checks the code and requires a fresh top-up choice after a balance change', async () => {
  const { api, sell } = await open();
  const lookup = vi
    .spyOn(api, 'counterVoucherBalance')
    .mockResolvedValueOnce({ balanceGrosze: 1000, validUntil: null, status: 'active' })
    .mockResolvedValueOnce({ balanceGrosze: 1001, validUntil: null, status: 'active' });
  sell
    .mockRejectedValueOnce(new ApiError(409, 'changed', 'VOUCHER_BALANCE_CHANGED'))
    .mockResolvedValueOnce({
      ...receipt,
      paymentMethod: 'voucher',
      voucherGrosze: 1001,
      restMethod: 'blik',
    });
  await checkout();
  await press(t.checkout.voucher);
  await typeCode('abcd');
  expect(lookup).not.toHaveBeenCalled();
  expect(button(sellAll)?.disabled).toBe(true);
  await typeCode('abcd-2345');
  expect(lookup).toHaveBeenCalledWith('org', 'loc', 'ABCD2345', expect.any(AbortSignal));
  expect(button(sellAll)?.disabled).toBe(true);
  const topUp = (amount: string) =>
    fill(t.checkout.topUp, { amount }) + ': ' + t.checkout.restBy.blik;
  await press(topUp('10,01\u00a0zł'));
  await press(sellAll, 2);
  expect(sell).toHaveBeenCalledTimes(1);
  expect(sell.mock.calls[0]![2]).toMatchObject({
    paymentMethod: 'voucher',
    voucherCode: 'ABCD2345',
    voucherGrosze: 1000,
    restMethod: 'blik',
  });
  expect(lookup).toHaveBeenCalledTimes(2);
  expect(button(sellAll)?.disabled).toBe(true);
  await press(topUp('10\u00a0zł'));
  await press(sellAll);
  expect(sell.mock.calls[1]![2]).toMatchObject({ voucherGrosze: 1001, restMethod: 'blik' });
  expect(sell.mock.calls[1]![2]).not.toHaveProperty('tipGrosze');
  expect(text(fill(w.done, { amount: total }))).toBeDefined();
});

it('N102 retries a fully covered sale with its original key without storing the code or looking it up twice', async () => {
  const { api, sell, render, store } = await open();
  const lookup = vi
    .spyOn(api, 'counterVoucherBalance')
    .mockResolvedValue({ balanceGrosze: 3000, validUntil: null, status: 'active' });
  sell
    .mockRejectedValueOnce(new Error('timeout'))
    .mockResolvedValueOnce({ ...receipt, paymentMethod: 'voucher', voucherGrosze: 2001 });
  await checkout();
  await press(t.checkout.voucher);
  await typeCode('ABCD2345');
  await press(sellAll);
  expect(sell.mock.calls[0]![2]).toMatchObject({ voucherGrosze: 2001, voucherCode: 'ABCD2345' });
  expect(sell.mock.calls[0]![2]).not.toHaveProperty('restMethod');
  expect(JSON.stringify([...store.snapshot()])).not.toContain('ABCD2345');
  await render(false);
  await render(true);
  expect(button(w.repeat)?.disabled).toBe(true);
  await typeCode('ABCD2345');
  await press(w.repeat);
  expect(lookup).toHaveBeenCalledTimes(1);
  expect(sell.mock.calls[1]).toEqual(sell.mock.calls[0]);
  expect(text(fill(w.done, { amount: total }))).toBeDefined();
});
