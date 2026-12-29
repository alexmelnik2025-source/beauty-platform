import { useEffect, useState } from 'react';
import { expect, it, vi } from 'vitest';
import { BusinessApi } from '../src/api';
import { pl } from '../src/locales/pl';
import { useVoucherBalance } from '../src/screens/VoucherSplit';

vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useEffect: vi.fn(),
  useState: vi.fn(),
}));
vi.mock('react-native', () => ({ StyleSheet: { create: (s: unknown) => s } }));
vi.mock('../src/ui', () => ({ colors: {} }));
vi.mock('../src/screens/TillCloseSection', () => ({
  dayRead: (_: AbortSignal, request: Promise<unknown>) => request,
}));

// Keep state between renders and run the lookup after reading the checkout result.
function checkout(reply: unknown) {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  vi.spyOn(api, 'visitVoucherBalance').mockResolvedValue(
    reply as Awaited<ReturnType<BusinessApi['visitVoucherBalance']>>,
  );
  const salon = {
    orgId: 'org',
    locationId: 'loc',
    orgName: 'Org',
    locationName: 'Salon',
    city: 'Warsaw',
    currency: 'PLN',
    role: 'owner' as const,
  };
  const state: unknown[] = [];
  let cleanup: ReturnType<Parameters<typeof useEffect>[0]>;
  let previous: readonly unknown[] | undefined;
  return (code = 'ABCD1234', visitId = 'visit', locationId = 'loc') => {
    let index = 0;
    vi.mocked(useState).mockImplementation((initial?: unknown) => {
      const slot = index++;
      if (!(slot in state)) state[slot] = initial;
      return [
        state[slot],
        (value: unknown) => {
          state[slot] = value;
        },
      ];
    });
    vi.mocked(useEffect).mockImplementation((effect, deps) => {
      if (deps && previous && deps.every((x, i) => x === previous?.[i])) return;
      cleanup?.();
      previous = deps;
      cleanup = effect();
    });
    return useVoucherBalance({ api, salon: { ...salon, locationId }, visitId, code, t: pl });
  };
}
it.each([
  null,
  {},
  { balanceGrosze: 100 },
  { status: 'active', balanceGrosze: -1 },
  { status: 'active', balanceGrosze: 1.5 },
  { status: 'active', balanceGrosze: '100' },
])('blocks an invalid balance response %j', async (reply) => {
  const render = checkout(reply);
  expect(render()).toEqual({ loading: true });
  await Promise.resolve();
  expect(render()).toEqual({ error: pl.error.generic });
});
it.each(['visit', 'location', 'retyped'])(
  'waits for a fresh balance after a change of %s',
  async (change) => {
    const render = checkout({ status: 'active', balanceGrosze: 100 });
    render();
    await Promise.resolve();
    expect(render()).toEqual({ balanceGrosze: 100 });
    if (change === 'retyped') render('ABCD');
    expect(
      render(
        'ABCD1234',
        change === 'visit' ? 'other' : 'visit',
        change === 'location' ? 'other' : 'loc',
      ),
    ).toEqual({ loading: true });
  },
);
it.each([
  ['active', pl.checkout.voucherEmpty],
  ['used', pl.checkout.voucherEmpty],
  ['expired', pl.vouchers.errorExpired],
  ['cancelled', pl.vouchers.errorCancelled],
] as const)('reports %s with zero remaining before offering a split', async (status, error) => {
  const render = checkout({ status, balanceGrosze: 0 });
  render();
  await Promise.resolve();
  expect(render()).toEqual({ error });
});
