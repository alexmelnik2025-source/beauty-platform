import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientApi, type ClientVoucherOrder, type PublicGiftVoucher } from '../src/api';
import { formatPrice } from '../src/format';
import { DICTIONARIES, fill } from '../src/i18n';
import { VoucherCheck } from '../src/screens/VoucherCheck';
import { BuyVoucher } from '../src/screens/voucher/BuyVoucher';
import { VoucherOrderScreen } from '../src/screens/voucher/VoucherOrderScreen';
import { buyWords } from '../src/screens/voucher/buyWords';

type Control = {
  label?: string;
  title?: string;
  accessibilityLabel?: string;
  role?: string;
  'aria-valuenow'?: number;
  children?: ReactNode;
  value?: string;
  onChangeText?: (text: string) => void;
  onPress?: () => void;
  style?: unknown;
};
const mounted = new Set<Control>();
function ControlView(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return typeof props.children === 'object' ? props.children : null;
}
vi.mock('expo-secure-store', () => ({}));
vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  StyleSheet: { create: (s: unknown) => s },
  AppState: { addEventListener: () => ({ remove: vi.fn() }) },
  Text: ControlView,
  View: ControlView,
  ScrollView: ControlView,
  Modal: ControlView,
  KeyboardAvoidingView: ControlView,
  TextInput: ControlView,
}));
vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));
vi.mock('../src/KeyboardSafe', () => ({
  KeyboardSafe: ControlView,
  useKeyboardFooter: () => ({}),
}));
vi.mock('../src/screens/SalonAction', () => ({ SalonAction: ControlView }));
vi.mock('../src/screens/SignInScreen', () => ({}));
vi.mock('../src/screens/voucher/ShareVoucher', () => ({ ShareVoucher: () => null }));
vi.mock('../src/ui', () => ({
  colors: {},
  Button: ControlView,
  Card: ControlView,
  Heading: ControlView,
  ErrorText: ControlView,
  Pressable: ControlView,
  FieldInput: ControlView,
}));

const t = DICTIONARIES.pl;
const w = buyWords.pl;
const order: ClientVoucherOrder = {
  id: 'order',
  number: 123456,
  salonName: 'Studio',
  amountGrosze: 20000,
  currency: 'PLN',
  gift: null,
  status: 'waiting',
  createdDate: '2027-02-10',
  expiresDate: '2027-02-24',
};
const balance: PublicGiftVoucher = {
  code: 'ABCD1234',
  amountGrosze: 20000,
  balanceGrosze: 5000,
  currency: 'PLN',
  status: 'active',
  validUntil: null,
};
const paid = {
  ...balance,
  id: 'card',
  orderId: order.id,
  salonName: order.salonName,
  gift: null,
  canGive: false,
  uses: [],
  soldDate: order.createdDate,
};
const control = (name: string) =>
  [...mounted].find((p) => p.label === name || p.accessibilityLabel === name || p.title === name)!;
const visible = (text: string) => [...mounted].some((p) => p.children === text);
const tap = (name: string, count = 1) =>
  act(async () => {
    const button = control(name);
    for (let i = 0; i < count; i++) button.onPress!();
  });
const poll = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
  });
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', { innerWidth: 320 });
  vi.stubGlobal('fetch', vi.fn());
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as Element,
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  expect(fetch).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
function setup() {
  const orderVoucher = vi.fn();
  const vouchers = vi.fn();
  const cancelVoucherOrder = vi.fn();
  const api = {
    signedIn: true,
    clientContact: async () => ({ name: 'Anna' }),
    orderVoucher,
    vouchers,
    cancelVoucherOrder,
  } as unknown as ClientApi;
  const props = { api, t, locale: 'pl' as const, onBack: vi.fn(), onSessionEnded: vi.fn() };
  const onOrdered = vi.fn();
  const buy = async () => {
    await act(async () =>
      root.render(
        createElement(BuyVoucher, {
          ...props,
          signedIn: true,
          onSignedIn: vi.fn(),
          onOrdered,
          salon: {
            slug: 'studio',
            name: 'Studio',
            currency: 'PLN',
            offer: { presetsGrosze: [20000], minGrosze: 1000, maxGrosze: 50000, validMonths: 12 },
          },
        }),
      ),
    );
    expect(control(w.otherAmount)).toBeDefined();
    await tap(w.next);
    expect(
      [...mounted].filter(
        (p) => Array.isArray(p.style) && p.style.some((style) => style?.flexDirection === 'column'),
      ),
    ).toHaveLength(4);
  };
  const wait = () =>
    act(async () => root.render(createElement(VoucherOrderScreen, { ...props, order })));
  const check = async () => {
    const read = vi.spyOn(ClientApi.prototype, 'voucherBalance').mockResolvedValue(balance);
    await act(async () => root.render(createElement(VoucherCheck, { ...props, slug: 'studio' })));
    await tap(t.salon.voucherTitle);
    expect(control(t.voucherCheck.code).style).toContainEqual(
      expect.objectContaining({ letterSpacing: 0 }),
    );
    await act(async () => control(t.voucherCheck.code).onChangeText!('abcd-1234'));
    return read;
  };
  return { ...props, onOrdered, orderVoucher, vouchers, cancelVoucherOrder, buy, wait, check };
}
const submit = fill(w.order, { amount: formatPrice(order.amountGrosze, order.currency, 'pl') });
it.each([
  null,
  {},
  { ...order, status: undefined },
  { ...order, status: 'cancelled' },
  { ...order, number: 0 },
  { ...order, expiresDate: '2027-02-30' },
])('retries an unconfirmed order %j with one request key', async (response) => {
  const { buy, orderVoucher, onOrdered } = setup();
  orderVoucher
    .mockResolvedValueOnce(response)
    .mockRejectedValueOnce(new TypeError())
    .mockResolvedValue(order);
  await buy();
  await tap(submit, 2);
  expect(onOrdered).not.toHaveBeenCalled();
  await tap(t.retry, 2);
  await tap(t.retry);
  expect(orderVoucher.mock.calls).toEqual(Array(3).fill(orderVoucher.mock.calls[0]));
  expect(onOrdered).toHaveBeenCalledExactlyOnceWith(order);
});
it('ignores a receipt after leaving checkout', async () => {
  const { buy, orderVoucher, onOrdered } = setup();
  let resolve!: (o: ClientVoucherOrder) => void;
  orderVoucher.mockReturnValue(
    new Promise((r) => {
      resolve = r;
    }),
  );
  await buy();
  await tap(submit);
  await act(async () => root.render(null));
  await act(async () => resolve(order));
  expect(onOrdered).not.toHaveBeenCalled();
});
it.each([
  { id: undefined },
  { validUntil: '2027-02-30' },
  { validUntil: undefined },
  { canGive: undefined },
])('keeps polling for an incomplete card %j', async (patch) => {
  const { wait, vouchers } = setup();
  vouchers
    .mockResolvedValueOnce({ items: [{ ...paid, ...patch }], orders: [] })
    .mockRejectedValueOnce(new TypeError())
    .mockResolvedValue({ items: [paid], orders: [] });
  await wait();
  await poll();
  expect(visible(w.waiting)).toBe(true);
  await poll();
  await poll();
  expect(visible(w.ready)).toBe(true);
  expect(vouchers).toHaveBeenCalledTimes(3);
});
it('lets the six-digit number wrap at 320px with large text and reads individual digits', async () => {
  await setup().wait();
  const number = control('1 2 3 4 5 6');
  expect(number.children).toBe(order.number);
  expect(number.style).toMatchObject({ overflowWrap: 'anywhere', maxWidth: '100%' });
});
it('ignores a late cancellation confirmation after leaving', async () => {
  const { wait, cancelVoucherOrder, onBack } = setup();
  let resolve!: (o: ClientVoucherOrder) => void;
  cancelVoucherOrder.mockReturnValue(
    new Promise((r) => {
      resolve = r;
    }),
  );
  await wait();
  await tap(w.cancel);
  await tap(w.cancelYes, 2);
  expect(cancelVoucherOrder).toHaveBeenCalledExactlyOnceWith(order.id);
  await act(async () => root.render(null));
  await act(async () => resolve({ ...order, status: 'cancelled' }));
  expect(onBack).not.toHaveBeenCalled();
});
it.each([undefined, 'OTHER123'])(
  'does not disclose a balance for an unconfirmed code %s',
  async (code) => {
    const read = await setup().check();
    read
      .mockResolvedValueOnce({ ...balance, code } as PublicGiftVoucher)
      .mockRejectedValueOnce(new TypeError());
    await tap(t.voucherCheck.check, 2);
    expect(read).toHaveBeenCalledExactlyOnceWith('studio', 'ABCD-1234');
    expect(control(t.voucherCheck.code)?.value).toBe('abcd-1234');
    await tap(t.retry);
    await tap(t.retry);
    expect(control(t.voucherCheck.remaining)).toMatchObject({
      role: 'progressbar',
      'aria-valuenow': 25,
    });
  },
);
it('discards the balance after closing and reopening the sheet', async () => {
  const read = await setup().check();
  let resolve!: (v: PublicGiftVoucher) => void;
  read.mockReturnValueOnce(
    new Promise((r) => {
      resolve = r;
    }),
  );
  await tap(t.voucherCheck.check);
  await tap(t.voucherCheck.close);
  await tap(t.salon.voucherTitle);
  await act(async () => resolve(balance));
  expect(control(t.voucherCheck.code).value).toBe('');
  expect(control(t.voucherCheck.remaining)).toBeUndefined();
});
