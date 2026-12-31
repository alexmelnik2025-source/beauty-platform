import React, { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BusinessApi, GiftVoucher } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { voucherLists, VouchersScreen } from '../src/screens/VouchersScreen';

const t = DICTIONARIES.en;
const v = t.vouchers;
const salon = {
  orgId: 'org',
  orgName: 'Org',
  locationId: 'loc',
  locationName: 'Salon',
  city: '',
  role: 'manager',
  currency: 'PLN',
} as const;
const expired: GiftVoucher = {
  id: 'old',
  code: 'ABCD1234',
  status: 'expired',
  amountGrosze: 5000,
  balanceGrosze: 5000,
  validUntil: '2025-12-31',
  soldDate: '2025-01-01',
  recipient: null,
  note: null,
  soldByName: null,
  paymentMethod: null,
  cancelledAt: null,
};
const used: GiftVoucher = {
  ...expired,
  id: 'spent',
  code: 'WXYZ5678',
  status: 'used',
  balanceGrosze: 0,
  validUntil: null,
};
const ledger = {
  vouchers: [expired, used],
  activeBalanceGrosze: 0,
  expiringSoon: { until: '2026-12-31', count: 0, balanceGrosze: 0 },
};
const payment = { id: 'payment', date: '2025-03-01', time: '12:30', amountGrosze: 5000 };

// Keep the screen, effects and drafts mounted. Only record currently visible native controls.
type Label = {
  children: ReactNode;
  accessibilityLiveRegion?: string;
  onLayout?: (e: { nativeEvent: { layout: { width: number; height: number } } }) => void;
};
type Action = { label: string; a11yLabel?: string; onPress: () => void };
type Field = { accessibilityLabel: string; multiline: boolean; numberOfLines?: number };
const fields = new Set<Field>();
const labels = new Set<Label>();
const actions = new Set<Action>();
function record<T>(items: Set<T>, item: T) {
  items.add(item);
  return () => {
    items.delete(item);
  };
}
function useLabel(props: Label) {
  React.useEffect(() => record(labels, props), [props]);
  return null;
}
function container({ children }: { children: ReactNode }) {
  return children;
}

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  View: (props: Label) => container(props),
  Text: (props: Label) => useLabel(props),
}));
vi.mock('../src/FormScrollView', () => ({ FormScrollView: (props: Label) => container(props) }));
vi.mock('../src/formFields', () => ({
  FormField(props: Field) {
    React.useEffect(() => record(fields, props), [props]);
    return null;
  },
}));
vi.mock('../src/screens/VisitVoucherSection', () => ({}));
vi.mock('../src/ui', async (original) => ({
  ...(await original<object>()),
  Card: (props: Label) => container(props),
  Heading: () => null,
  ErrorText: (props: Label) => useLabel(props),
  Button(props: Action) {
    React.useEffect(() => record(actions, props), [props]);
    return null;
  },
}));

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
  voucherLists.clear(salon);
  vi.unstubAllGlobals();
});

async function mount(overrides: object) {
  const api = {
    location: async () => ({ onlineBookingEnabled: false }),
    voucherOrders: async () => ({ orders: [] }),
    giftVouchers: async () => ledger,
    ...overrides,
  } as unknown as BusinessApi;
  await act(async () =>
    root.render(
      createElement(VouchersScreen, {
        api,
        locale: 'en',
        t,
        salon,
        onBack: vi.fn(),
      }),
    ),
  );
}
function matches(text: string) {
  return [...labels].filter(({ children }) => React.Children.toArray(children).join('') === text);
}
function button(name: string) {
  return [...actions].find((action) => (action.a11yLabel ?? action.label) === name);
}
async function press(name: string, twice = false) {
  const action = button(name);
  if (!action) throw new Error('Missing button: ' + name);
  await act(async () => {
    action.onPress();
    if (twice) action.onPress();
  });
}

it('announces an empty ledger only after a successful read and hides export', async () => {
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  await mount({
    giftVouchers: async () => {
      await pending;
      return { ...ledger, vouchers: [] };
    },
  });
  expect(matches(t.loading)).toHaveLength(1);
  expect(matches(v.empty)).toHaveLength(0);
  await act(async () => finish());
  expect(matches(t.loading)).toHaveLength(0);
  expect(matches(v.empty)).toMatchObject([{ accessibilityLiveRegion: 'polite' }]);
  expect(button(v.csv)).toBeUndefined();
  expect(button(t.retry)).toBeUndefined();
});

it.each([
  { voucher: expired, status: v.statusExpired, uses: [] },
  { voucher: used, status: v.statusUsed, uses: [payment] },
] as const)(
  'shows $voucher.status in both the ledger and card without offering payment or cancellation',
  async ({ voucher, status, uses }) => {
    const giftVoucher = vi.fn().mockResolvedValue({ voucher, uses });
    await mount({ giftVoucher });
    const title = voucher.code + ' · ' + status;
    expect(matches(title)).toHaveLength(1);
    expect(button(v.cancel + ' ' + voucher.code)).toBeUndefined();
    await press(v.show + ' ' + voucher.code);
    expect(giftVoucher).toHaveBeenCalledWith('org', 'loc', voucher.id, expect.anything());
    expect(matches(title)).toHaveLength(2);
    expect([...actions].map((action) => action.label)).not.toContain(v.pay);
    expect(matches(v.noUses)).toHaveLength(uses.length ? 0 : 1);
    if (uses.length) expect([...actions].map((action) => action.label)).toContain(v.undoUse);
  },
);

it('retries a failed ledger once on double tap without reporting an empty salon', async () => {
  const giftVouchers = vi
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue(ledger);
  await mount({ giftVouchers });
  expect(matches(v.empty)).toHaveLength(0);
  expect(button(v.csv)).toBeUndefined();
  await press(t.retry, true);
  expect(giftVouchers).toHaveBeenCalledTimes(2);
  expect(button(t.retry)).toBeUndefined();
  expect(button(v.show + ' ' + expired.code)).toBeDefined();
  expect(button(v.csv)).toBeDefined();
});

it('retries the selected card without reloading the ledger', async () => {
  const giftVouchers = vi.fn().mockResolvedValue(ledger);
  const giftVoucher = vi
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ voucher: used, uses: [payment] });
  await mount({ giftVouchers, giftVoucher });
  await press(v.show + ' ' + used.code);
  expect(matches(used.code + ' · ' + v.statusUsed)).toHaveLength(1);
  await press(t.retry);
  expect(giftVoucher).toHaveBeenCalledTimes(2);
  expect(giftVoucher).toHaveBeenLastCalledWith('org', 'loc', used.id, expect.anything());
  expect(giftVouchers).toHaveBeenCalledTimes(1);
  expect(button(t.retry)).toBeUndefined();
  expect(matches(used.code + ' · ' + v.statusUsed)).toHaveLength(2);
});

it('ignores a late response for the previously selected voucher', async () => {
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const giftVoucher = vi
    .fn()
    .mockImplementationOnce(async () => {
      await pending;
      return { voucher: expired, uses: [] };
    })
    .mockResolvedValue({ voucher: used, uses: [payment] });
  await mount({ giftVoucher });
  await press(v.show + ' ' + expired.code);
  await press(v.show + ' ' + used.code);
  expect(giftVoucher.mock.calls[0]?.[3].aborted).toBe(true);
  await act(async () => finish());
  expect(matches(used.code + ' · ' + v.statusUsed)).toHaveLength(2);
  expect(matches(expired.code + ' · ' + v.statusExpired)).toHaveLength(1);
});

it('keeps the accessible code field multiline when its label grows on a narrow screen', async () => {
  await mount({});
  const field = () => [...fields].find((item) => item.accessibilityLabel === v.code);
  expect(field()?.multiline).toBe(false);
  const layout = matches(v.code)[0]?.onLayout;
  // Simulate the measured label at double text size on a 320 px screen.
  await act(async () => layout?.({ nativeEvent: { layout: { width: 288, height: 40 } } }));
  expect(field()).toMatchObject({ multiline: true, numberOfLines: 3 });
});

it('aborts the unfinished card read when leaving the screen', async () => {
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const giftVoucher = vi.fn(
    async (_org: string, _loc: string, _id: string, _signal: AbortSignal) => {
      await pending;
      return { voucher: expired, uses: [] };
    },
  );
  await mount({ giftVoucher });
  await press(v.show + ' ' + expired.code);
  const signal = giftVoucher.mock.calls[0]?.[3];
  expect(signal?.aborted).toBe(false);
  await act(async () => root.render(null));
  expect(signal?.aborted).toBe(true);
  await act(async () => finish());
  expect(labels.size).toBe(0);
});
