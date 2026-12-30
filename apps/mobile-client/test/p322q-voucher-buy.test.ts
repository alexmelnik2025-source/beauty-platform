import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError, type ClientApi, type ClientVoucherOrder } from '../src/api';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { buyWords } from '../src/screens/voucher/buyWords';
import { VoucherOrderScreen } from '../src/screens/voucher/VoucherOrderScreen';
import { typedAmount, voucherDay } from '../src/voucherBuy';

const offer = { presetsGrosze: [0], minGrosze: 0, maxGrosze: 999_999_900, validMonths: 12 };
it('keeps the largest grouped amount exact and rejects zero and overflow', () => {
  expect(typedAmount('0 000', offer)).toBeNull();
  expect(typedAmount('9\u202f999\u00a0999', offer)).toBe(999_999_900);
  expect(typedAmount('10 000 000', { ...offer, maxGrosze: 1_000_000_000 })).toBeNull();
});
it('does not guess a price from a malformed list of presets', () => {
  expect(
    typedAmount('50', {
      ...offer,
      presetsGrosze: '15000' as unknown as number[],
      minGrosze: 10000,
    }),
  ).toBeNull();
});
it('does not treat a missing lower bound as zero', () => {
  expect(typedAmount('1', { ...offer, minGrosze: null as unknown as number })).toBeNull();
});
it.each(LOCALES)('keeps invalid salon dates out of the card in %s', (locale) => {
  expect(voucherDay('2027-02-29', locale)).toBe('—');
  expect(voucherDay('', locale)).toBe('—');
  expect(voucherDay('2028-02-29', locale)).toContain('29');
});

const buttons = new Map<string, () => void>();
const labels = new Set<string>();
function Label({ children }: { children: string }) {
  useLayoutEffect(() => {
    labels.add(children);
    return () => {
      labels.delete(children);
    };
  }, [children]);
  return null;
}
function Group({ children }: { children: ReactNode }) {
  return children;
}
vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  StyleSheet: { create: (s: unknown) => s },
  AppState: { addEventListener: () => ({ remove: vi.fn() }) },
  View: Group,
  ScrollView: Group,
  Text: Label,
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Heading: Label,
  ErrorText: Label,
  Button: ({ label, onPress }: { label: string; onPress: () => void }) => {
    useLayoutEffect(() => {
      buttons.set(label, onPress);
      return () => {
        buttons.delete(label);
      };
    }, [label, onPress]);
    return null;
  },
}));
vi.mock('../src/screens/voucher/ShareVoucher', () => ({ ShareVoucher: () => null }));

const order: ClientVoucherOrder = {
  id: 'o1',
  salonName: 'Studio',
  number: 4821,
  amountGrosze: 20000,
  currency: 'PLN',
  gift: null,
  status: 'waiting',
  createdDate: '2026-12-27',
  expiresDate: '2027-01-10',
};
const paid = {
  ...order,
  orderId: order.id,
  id: 'v',
  code: 'JQXVKCDZ',
  status: 'active',
  validUntil: null,
  balanceGrosze: 20000,
  canGive: false,
  uses: [],
  soldDate: order.createdDate,
};
const w = buyWords.pl;
let root: ReturnType<typeof createRoot> | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
async function open() {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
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
  const vouchers = vi.fn();
  const cancelVoucherOrder = vi.fn();
  const onBack = vi.fn();
  const api = { signedIn: true, vouchers, cancelVoucherOrder } as unknown as ClientApi;
  await act(async () =>
    root!.render(
      createElement(VoucherOrderScreen, {
        order,
        api,
        onBack,
        t: DICTIONARIES.pl,
        locale: 'pl',
        onSessionEnded: vi.fn(),
      }),
    ),
  );
  return { vouchers, cancelVoucherOrder, onBack };
}
const poll = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
  });
const press = (label: string, count = 1) =>
  act(async () => {
    for (let i = 0; i < count; i++) buttons.get(label)!();
  });

it.each([
  { items: [{}], orders: [] },
  { items: [{ orderId: 1 }], orders: [] },
  { items: [], orders: [{ id: ' ' }] },
  { items: [{ ...paid, amountGrosze: 0 }], orders: [] },
  { items: [] },
  { items: [], orders: [{}] },
  { items: [{ orderId: order.id }], orders: [] },
  { items: [{ ...paid, gift: {} }], orders: [] },
])('keeps polling after an incomplete wallet %j and a disconnect', async (response) => {
  const { vouchers } = await open();
  vouchers
    .mockResolvedValueOnce(response)
    .mockRejectedValueOnce(new TypeError())
    .mockResolvedValueOnce({ items: [paid], orders: [] });
  await poll();
  expect(labels.has(w.waiting)).toBe(true);
  await poll();
  expect(labels.has(w.waiting)).toBe(true);
  await poll();
  expect(labels.has(w.ready)).toBe(true);
  expect(labels.has('JQXV KCDZ')).toBe(true);
  await poll();
  expect(vouchers).toHaveBeenCalledTimes(3);
});
it('stops polling when both complete lists are empty', async () => {
  const { vouchers } = await open();
  vouchers.mockResolvedValue({ items: [], orders: [] });
  await poll();
  await poll();
  expect(labels.has(w.gone)).toBe(true);
  expect(vouchers).toHaveBeenCalledTimes(1);
});
it('cancels once per double tap and only leaves after confirmation for this order', async () => {
  const { cancelVoucherOrder, onBack } = await open();
  cancelVoucherOrder
    .mockRejectedValueOnce(new TypeError())
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ id: 'other', status: 'cancelled' })
    .mockResolvedValueOnce({ ...order, status: 'cancelled' });
  await press(w.cancel);
  await press(w.cancelYes, 2);
  expect(cancelVoucherOrder).toHaveBeenCalledTimes(1);
  expect(labels.has(DICTIONARIES.pl.error.network)).toBe(true);
  await press(w.cancelYes);
  await press(w.cancelYes);
  expect(onBack).not.toHaveBeenCalled();
  await press(w.cancelYes);
  expect(onBack).toHaveBeenCalledTimes(1);
});
it('refreshes immediately if payment beat cancellation', async () => {
  const { cancelVoucherOrder, vouchers, onBack } = await open();
  cancelVoucherOrder.mockRejectedValueOnce(new ApiError(409, 'paid', 'VOUCHER_ORDER_PAID'));
  vouchers.mockResolvedValueOnce({ items: [paid], orders: [] });
  await press(w.cancel);
  await press(w.cancelYes);
  expect(labels.has(w.ready)).toBe(true);
  expect(onBack).not.toHaveBeenCalled();
});
