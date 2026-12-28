import { useEffect, useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { ClientApi } from '../src/api';
import { pl as t } from '../src/locales/pl';
import { carrierName, ShippingOrders } from '../src/screens/ShippingOrders';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/storage', () => ({ tokenStore: {} }));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: vi.fn(),
  useEffect: vi.fn(),
  useRef: (current: unknown) => ({ current }),
}));

afterEach(() => {
  vi.resetAllMocks();
  vi.useRealTimers();
});

async function load(payload: unknown) {
  vi.useFakeTimers();
  const api = new ClientApi('', { get: async () => 'client', set: async () => {} });
  vi.spyOn(api, 'shippingOrders').mockResolvedValue(
    payload as Awaited<ReturnType<ClientApi['shippingOrders']>>,
  );
  const rows = vi.fn();
  const failure = vi.fn();
  const snapshot = vi.fn();
  vi.mocked(useState)
    .mockReturnValueOnce([true, vi.fn()])
    .mockReturnValueOnce([0, vi.fn()])
    .mockReturnValueOnce([null, rows])
    .mockReturnValueOnce(['', failure])
    .mockReturnValueOnce([null, snapshot])
    .mockReturnValueOnce([false, vi.fn()]);
  ShippingOrders({ api, t, locale: 'pl' });
  const cleanup = vi.mocked(useEffect).mock.calls.at(-1)![0]();
  await vi.advanceTimersByTimeAsync(0);
  cleanup?.();
  return { rows, failure, snapshot };
}

it.each([
  {},
  { orders: {} },
  { orders: [null] },
  { orders: [{ id: 'a' }] },
  { orders: [{ id: 'a', items: [null] }] },
])('offers retry without caching an unreadable response %j', async (payload) => {
  const { rows, failure, snapshot } = await load(payload);
  expect(failure).toHaveBeenLastCalledWith(t.error.network);
  expect(snapshot).not.toHaveBeenCalled();
  expect(rows).not.toHaveBeenCalled();
});

it('accepts a genuinely empty order history', async () => {
  const { rows, failure } = await load({ orders: [] });
  expect(rows).toHaveBeenCalledWith([]);
  expect(failure).toHaveBeenLastCalledWith('');
});

it('omits a malformed carrier while retaining unknown carrier names', () => {
  expect(carrierName(42 as unknown as string, t)).toBeUndefined();
  expect(carrierName('dhl', t)).toBe('DHL');
});
