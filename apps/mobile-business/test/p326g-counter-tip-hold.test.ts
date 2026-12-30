import { useContext, useEffect, useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { BusinessApi, CounterProduct } from '../src/api';
import { checkoutAmounts } from '../src/checkout';
import { pl } from '../src/locales/pl';
import type { SalonChoice } from '../src/screens/SalonsScreen';
import { useCounterProducts } from '../src/screens/useCounterProducts';
import { useSettleHold } from '../src/settleHold';
import { parseTip, tipInput } from '../src/tip';

vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useContext: vi.fn(),
  useEffect: vi.fn(),
  useState: vi.fn(),
  useCallback: (fn: unknown) => fn,
  useRef: (current: unknown) => ({ current }),
}));
vi.mock('../src/screens/HistoryScreen', () => ({
  // Let even an aborted request finish so the hook must ignore its result.
  withNetworkTimeout: (request: Promise<unknown>) => request,
}));

afterEach(() => vi.clearAllMocks());

const product: CounterProduct = {
  id: 'gel',
  name: 'Gel',
  priceGrosze: 0,
  available: 0,
  barcode: null,
  catalogProductId: null,
};

function counter() {
  const counterProducts = vi.fn<BusinessApi['counterProducts']>();
  const products = vi.fn();
  const error = vi.fn();
  vi.mocked(useState).mockReturnValueOnce([null, products]).mockReturnValueOnce([null, error]);
  const { load } = useCounterProducts({ counterProducts } as unknown as BusinessApi, pl, {
    orgId: 'org',
    locationId: 'shop',
  } as SalonChoice);
  return { load, counterProducts, products, error };
}

it.each([
  { list: undefined },
  { list: {} },
  { list: [product, null] },
  { list: [{ ...product, id: '' }] },
  { list: [{ ...product, name: undefined }] },
  { list: [{ ...product, priceGrosze: undefined }] },
  { list: [{ ...product, priceGrosze: 1.5 }] },
  { list: [{ ...product, available: undefined }] },
])('offers a retry instead of displaying incomplete products: $list', async ({ list }) => {
  const { load, counterProducts, products, error } = counter();
  counterProducts.mockResolvedValueOnce(list as CounterProduct[]).mockResolvedValueOnce([]);
  expect(await load(true)).toBeNull();
  expect(products).toHaveBeenLastCalledWith(null);
  expect(error).toHaveBeenLastCalledWith(pl.error.generic);
  expect(await load()).toEqual([]);
  expect(products).toHaveBeenLastCalledWith([]);
  expect(error).toHaveBeenLastCalledWith(null);
});

it.each(['success', 'failure'])('ignores a late %s after a double tap on retry', async (result) => {
  const { load, counterProducts, products, error } = counter();
  let finish!: () => void;
  const first = new Promise<CounterProduct[]>((resolve, reject) => {
    finish = () => (result === 'success' ? resolve([]) : reject(new Error('offline')));
  });
  const latest = [product, { ...product, id: 'wax', priceGrosze: 10_000_000, available: null }];
  counterProducts.mockReturnValueOnce(first).mockResolvedValueOnce(latest);
  const stale = load();
  expect(await load()).toEqual(latest);
  expect(counterProducts.mock.calls[0]![2]?.aborted).toBe(true);
  finish();
  expect(await stale).toBeNull();
  expect(products).toHaveBeenCalledTimes(1);
  expect(products).toHaveBeenCalledWith(latest);
  expect(error).toHaveBeenLastCalledWith(null);
});

it('releases each settlement hold only when its own form closes', () => {
  const checkout = vi.fn();
  const booking = vi.fn();
  const hold = vi.fn().mockReturnValueOnce(checkout).mockReturnValueOnce(booking);
  vi.mocked(useContext).mockReturnValue({ hold });
  useSettleHold();
  useSettleHold();
  const closeCheckout = vi.mocked(useEffect).mock.calls[0]![0]();
  const closeBooking = vi.mocked(useEffect).mock.calls[1]![0]();
  closeBooking?.();
  expect(booking).toHaveBeenCalledTimes(1);
  expect(checkout).not.toHaveBeenCalled();
  closeCheckout?.();
  expect(checkout).toHaveBeenCalledTimes(1);
});

it.each([
  [0, 0],
  [9, 0],
  [10, 1],
  [29, 1],
  [30, 2],
  [9_999_990, 500_000],
] as const)(
  'rounds a 5%% tip on %i grosze once and preserves it when edited',
  (service, expected) => {
    const { tip } = checkoutAmounts(service, 0, '', 0, 5);
    expect(tip).toBe(expected);
    expect(parseTip(tipInput(tip))).toBe(expected);
  },
);

it('keeps the last grosz at the manual tip limit and rejects excess precision', () => {
  expect(tipInput(null)).toBe('');
  expect(tipInput(undefined)).toBe('');
  expect(parseTip('99\u202f999,99')).toBe(9_999_999);
  expect(parseTip(tipInput(10_000_000))).toBe(10_000_000);
  expect(parseTip('100 000,01')).toBeNull();
  expect(parseTip('99 999,995')).toBeNull();
});
