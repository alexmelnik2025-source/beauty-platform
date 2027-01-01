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
  a11yLabel?: string;
  children?: ReactNode;
  value?: string;
  onChangeText?: (text: string) => void;
  onPress?: () => void;
  error?: string;
  onSubmitEditing?: () => void;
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
  amountGrosze: 12500,
  currency: 'PLN',
  gift: null,
  status: 'waiting',
  createdDate: '2027-02-10',
  expiresDate: '2027-02-24',
};
const balance: PublicGiftVoucher = {
  code: 'ABCD1234',
  amountGrosze: 12500,
  balanceGrosze: 3125,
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
  [...mounted].find(
    (p) =>
      p.label === name || p.a11yLabel === name || p.accessibilityLabel === name || p.title === name,
  )!;
const visible = (text: string | number) => [...mounted].some((p) => p.children === text);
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
const edit = (name: string, value: string) => act(async () => control(name).onChangeText!(value));
const submit = (amount: number) => fill(w.order, { amount: formatPrice(amount, 'PLN', 'pl') });

it('replaces a failed preset order with a corrected custom amount and waits for its own payment', async () => {
  const orderVoucher = vi.fn().mockRejectedValueOnce(new TypeError()).mockResolvedValue(order);
  const other = { ...paid, id: 'other', orderId: 'earlier', code: 'WXYZ9876' };
  const vouchers = vi
    .fn()
    .mockRejectedValueOnce(new TypeError())
    .mockResolvedValueOnce({ items: [other], orders: [order] })
    .mockResolvedValueOnce({ items: [other, paid], orders: [] });
  const api = {
    signedIn: true,
    clientContact: async () => ({ name: 'Anna' }),
    orderVoucher,
    vouchers,
  } as unknown as ClientApi;
  const props = { api, t, locale: 'pl' as const, onBack: vi.fn(), onSessionEnded: vi.fn() };
  const onOrdered = vi.fn((receipt: ClientVoucherOrder) =>
    root.render(createElement(VoucherOrderScreen, { ...props, order: receipt })),
  );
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
  await tap(w.next);
  await tap(submit(20000));
  expect(control(t.retry)).toBeDefined();
  await tap(w.back);
  for (const input of ['0', '125,00']) {
    await edit(w.otherAmount, input);
    await tap(w.next);
    expect(control(w.otherAmount)).toMatchObject({ value: input, error: expect.any(String) });
    expect(orderVoucher).toHaveBeenCalledOnce();
  }
  await edit(w.otherAmount, '125');
  expect(control(w.otherAmount).error).toBeUndefined();
  await tap(w.next);
  await tap(submit(12500), 2);
  expect(orderVoucher.mock.calls.map(([body]) => body)).toEqual([
    { slug: 'studio', amountGrosze: 20000, gift: null },
    { slug: 'studio', amountGrosze: 12500, gift: null },
  ]);
  const keys = orderVoucher.mock.calls.map(([, key]) => key);
  expect(keys).toEqual([expect.any(String), expect.any(String)]);
  expect(keys[1]).not.toBe(keys[0]);
  expect(onOrdered).toHaveBeenCalledExactlyOnceWith(order);

  for (let attempt = 1; attempt <= 2; attempt++) {
    await poll();
    expect(vouchers).toHaveBeenCalledTimes(attempt);
    expect(visible(w.waiting)).toBe(true);
    expect(visible(order.number)).toBe(true);
    expect(visible('WXYZ 9876')).toBe(false);
  }
  await poll();
  expect(visible(w.ready)).toBe(true);
  expect(visible('ABCD 1234')).toBe(true);
  expect(visible('WXYZ 9876')).toBe(false);
  expect(visible(order.number)).toBe(false);
});

it('distinguishes an invalid entry from a mismatched reply when keyboard and button submit together', async () => {
  const v = t.voucherCheck;
  const api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
  const read = vi
    .spyOn(ClientApi.prototype, 'voucherBalance')
    .mockResolvedValueOnce({ ...balance, code: 'ABCD1235', balanceGrosze: 12500 })
    .mockResolvedValueOnce(balance);
  await act(async () =>
    root.render(createElement(VoucherCheck, { api, t, locale: 'pl', slug: 'studio' })),
  );
  await tap(t.salon.voucherTitle);
  await edit(v.code, 'abcd 123!');
  await act(async () => control(v.code).onSubmitEditing!());
  expect(visible(`! ${v.notFound}`)).toBe(true);
  expect(read).not.toHaveBeenCalled();

  const printed = '  ab cd\u00a0- 12 34 ';
  await edit(v.code, printed);
  await act(async () => {
    control(v.code).onSubmitEditing!();
    control(v.check).onPress!();
  });
  expect(read).toHaveBeenCalledExactlyOnceWith('studio', 'ABCD-1234');
  expect(control(v.code).value).toBe(printed);
  expect(visible(t.error.generic)).toBe(true);
  expect(visible(`! ${v.notFound}`)).toBe(false);
  expect(visible(v.remaining)).toBe(false);
  await tap(t.retry);
  expect(read).toHaveBeenCalledTimes(2);
  expect(read).toHaveBeenLastCalledWith('studio', 'ABCD-1234');
  expect(visible(formatPrice(3125, 'PLN', 'pl'))).toBe(true);
  expect(visible(v.statusActive)).toBe(true);
});
