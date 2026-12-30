import { afterEach, expect, it, vi } from 'vitest';
import React, { act, createElement, type ReactNode } from 'react';
import type { BusinessApi, LoyaltyProgram } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { BusinessNetwork } from '../src/network';
import type { SalonChoice } from '../src/screens/SalonsScreen';
import { loyaltySections, useLoyaltyLoad } from '../src/screens/useLoyaltyLoad';

vi.mock('react-native', () => vi.importActual('react-native-web'));

function sections(api: object) {
  return loyaltySections(api as BusinessApi, { orgId: 'org', locationId: 'loc' } as SalonChoice);
}

const current = { version: 0, enabled: false } as LoyaltyProgram;
const signal = () => new AbortController().signal;

it('keeps the successful retry when an older transaction list arrives after activation', async () => {
  let finish!: (rows: object[]) => void;
  const latest = [{ id: 'new' }];
  const { history, program } = sections({
    loyaltyTransactions: vi
      .fn()
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      )
      .mockResolvedValue(latest),
  });
  const old = history.read(signal());
  await program.save(Promise.resolve({ ...current, enabled: true, version: 1 }));
  await history.read(signal());
  finish([]);
  expect(await old).toBe(latest);
  expect(history.fresh()).toBe(latest);
});

it.each([
  ['program', 'loyaltyProgram', {}, current],
  ['program', 'loyaltyProgram', null, current],
  ['history', 'loyaltyTransactions', {}, []],
  ['tiers', 'loyaltyTiers', {}, { tiers: [] }],
  ['promos', 'loyaltyBonusRules', { rules: null }, { rules: [] }],
  ['products', 'products', {}, { products: [] }],
  ['team', 'staff', null, []],
] as const)('rejects incomplete %s data and allows retry', async (key, method, broken, valid) => {
  const request = vi.fn().mockResolvedValueOnce(broken).mockResolvedValue(valid);
  const load = sections({ [method]: request })[key];
  await expect(load.read(signal())).rejects.toThrow();
  expect(load.fresh()).toBeNull();
  expect(await load.read(signal())).toEqual(key === 'products' ? [] : valid);
  expect(request).toHaveBeenCalledTimes(2);
});

afterEach(() => vi.unstubAllGlobals());

it('honours reconnect even before the failed read finishes unwinding', async () => {
  const { createRoot } = await vi.importActual<{
    createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
  }>('react-dom/client');
  vi.stubGlobal('React', React);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot({
    nodeType: 11,
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
  const network = new BusinessNetwork();
  network.subscribe(() => {
    if (network.snapshot()?.retry) network.reconnect();
  });
  const request = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(current);
  const { program } = sections({
    loyaltyProgram: (_org: string, signal: AbortSignal) =>
      network.send(request, true, signal, 'program'),
  });
  function Screen() {
    useLoyaltyLoad(program, DICTIONARIES.en, 'Loyalty');
    return null;
  }
  try {
    await act(async () => root.render(createElement(Screen)));
    expect(request).toHaveBeenCalledTimes(2);
    expect(program.fresh()).toBe(current);
    expect(network.snapshot()).toBeNull();
  } finally {
    act(() => root.unmount());
  }
});
