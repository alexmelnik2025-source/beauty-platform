import { createElement, useEffect, useState, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import type { BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { VouchersScreen } from '../src/screens/VouchersScreen';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
}));
vi.mock('../src/FormScrollView', async (original) => ({
  ...(await original<object>()),
  FormScrollView: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../src/screens/VisitVoucherSection', () => ({}));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useEffect: vi.fn(),
  useState: vi.fn(),
}));
vi.mock('../src/formDrafts', () => ({
  useFormDraft: (key: string, initial: unknown) => [
    key === 'vouchers.lookup' ? { code: 'ABCD1234' } : initial,
    vi.fn(),
    vi.fn(),
  ],
}));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
const t = DICTIONARIES.en;
const voucher = {
  id: 'a',
  code: 'ABCD1234',
  status: 'active',
  amountGrosze: 5000,
  balanceGrosze: 5000,
  validUntil: null,
  soldDate: '2026-12-01',
};
const list = {
  vouchers: [voucher],
  activeBalanceGrosze: 5000,
  expiringSoon: { until: '2026-12-31', count: 0, balanceGrosze: 0 },
};

async function read(details: unknown, ledger: unknown) {
  const api = {
    voucherOrders: async () => ({ orders: [] }),
    giftVoucherByCode: async () => details,
    giftVouchers: async () => ledger,
  } as unknown as BusinessApi;
  const screen = createElement(VouchersScreen, {
    api,
    locale: 'en',
    t,
    onBack: vi.fn(),
    salon: {
      orgId: 'org',
      orgName: 'Org',
      locationId: 'loc',
      locationName: 'Salon',
      city: '',
      role: 'manager',
      currency: 'PLN',
    },
  });
  // Run mount effects once and render the state after both reads settle.
  const state: unknown[] = [];
  let index = 0;
  vi.mocked(useState).mockImplementation((initial?: unknown) => {
    const slot = index++;
    if (slot === state.length) state.push(initial);
    return [
      state[slot],
      (value: unknown) => {
        state[slot] = typeof value === 'function' ? value(state[slot]) : value;
      },
    ];
  });
  vi.mocked(useEffect).mockClear();
  renderToStaticMarkup(screen);
  const cleanup = vi.mocked(useEffect).mock.calls.map(([effect]) => effect());
  try {
    await new Promise((resolve) => setTimeout(resolve, 0));
    index = 0;
    return renderToStaticMarkup(screen);
  } finally {
    for (const dispose of cleanup) dispose?.();
  }
}

it.each([
  ['missing payment history', { voucher }, list],
  ['missing vouchers', { voucher, uses: [] }, {}],
  ['missing expiry totals', { voucher, uses: [] }, { ...list, expiringSoon: undefined }],
  ['missing balance', { voucher: { ...voucher, balanceGrosze: undefined }, uses: [] }, list],
] as const)('offers a retry for %s', async (_, details, ledger) => {
  const html = await read(details, ledger);
  expect(html).toContain(t.retry);
  expect(html).not.toContain('NaN');
});

it('accepts a complete voucher with no payments', async () => {
  const html = await read({ voucher, uses: [] }, list);
  expect(html).toContain(t.vouchers.noUses);
  expect(html).not.toContain(t.retry);
});
