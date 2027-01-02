import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ClientApi, ClientLoyaltyCard, ClientVoucher } from '../src/api';
import { pl } from '../src/locales/pl';
import { VisitsScreen } from '../src/screens/VisitsScreen';
import { walletWords } from '../src/screens/walletWords';

type Control = {
  children?: ReactNode;
  role?: string;
  accessibilityRole?: string;
  accessibilityLabel?: string;
  accessibilityState?: { selected?: boolean };
  'aria-valuenow'?: number;
  onPress?: () => void;
};

// Track committed controls, including those preserved across tab changes.
const mounted = new Set<Control>();
function Leaf(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return null;
}
function Group({ children }: Control) {
  return children;
}
function View(props: Control) {
  return props.role === 'progressbar' ? createElement(Leaf, props) : props.children;
}

vi.mock('../src/storage', () => ({ tokenStore: { get: vi.fn() } }));
vi.mock('../src/screens/VisitScreen', () => ({}));
vi.mock('../src/screens/profile/ProfileIcon', () => ({}));
vi.mock('../src/screens/ProfileSettings', () => ({ ProfileSettings: () => null }));
vi.mock('../src/screens/BirthdayRow', () => ({ BirthdayRow: () => null }));
vi.mock('react-native', () => ({
  AppState: { currentState: 'active' },
  Platform: { OS: 'web' },
  StyleSheet: { create: (styles: unknown) => styles },
  RefreshControl: () => null,
  ScrollView: Group,
  View,
  Text: Leaf,
}));
vi.mock('../src/ui', () => ({
  colors: {},
  ErrorText: Leaf,
  Button: Leaf,
  Heading: Leaf,
  LoadingCards: Leaf,
  Card: Group,
  Pressable: Leaf,
}));

const words = walletWords.pl;
const card: ClientLoyaltyCard = {
  organization: { id: 's', name: 'Studio' },
  bookingSlug: null,
  currency: 'PLN',
  enabled: true,
  mode: 'points',
  balance: 0,
  lifetimeEarned: 0,
  spending: { percent: 50, minimumBalance: 100_000.01, missing: 100_000.01, partly: false },
  earning: {
    stampsPerVisit: 0,
    pointsPerUnit: 1,
    spendUnitGrosze: 100,
    minSpendGrosze: 0,
    pointsValidityDays: null,
  },
  next: null,
  rewards: [],
  coupons: [],
  history: [],
  tier: null,
  bonuses: [],
};
const expired: ClientVoucher = {
  id: 'v',
  salonName: 'Salon',
  code: 'ABCD1234',
  currency: 'PLN',
  amountGrosze: 100_000_001,
  balanceGrosze: 100_000_000,
  status: 'expired',
  soldDate: '2024-01-01',
  validUntil: '2024-12-31',
  orderId: null,
  gift: null,
  canGive: false,
  uses: [{ id: 'u', date: '2024-02-01', amountGrosze: 1, serviceName: null }],
};

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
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
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

function openWallet(
  initialWallet: 'bonuses' | 'vouchers',
  reads: Pick<ClientApi, 'loyalty' | 'vouchers'>,
) {
  return act(async () =>
    root.render(
      createElement(VisitsScreen, {
        api: { signedIn: true, ...reads } as ClientApi,
        section: 'profile',
        initialWallet,
        visible: true,
        locale: 'pl',
        t: pl,
        person: {
          id: 'client',
          email: 'client@example.test',
          locale: 'pl',
          receiveVisitSummary: true,
        },
        favoritesVersion: 0,
        onLocale: vi.fn(),
        onBook: vi.fn(),
        onOpenSalon: vi.fn(),
        onSessionEnded: vi.fn(),
        onAppearance: () => {},
        onDeleteAccount: vi.fn(),
        onSignOut: async () => {},
        onVoucherOrder: vi.fn(),
        onBuyVoucher: vi.fn(),
      }),
    ),
  );
}
function tab(label: string) {
  const button = [...mounted].find(
    (p) => p.accessibilityRole === 'tab' && p.accessibilityLabel === label,
  );
  if (!button?.onPress) throw new Error(label);
  return button;
}
const normalize = (value?: string) => value?.replace(/\s/g, ' ');
const texts = () =>
  [...mounted].map((p) => (typeof p.children === 'string' ? normalize(p.children) : null));
const bars = () => [...mounted].filter((p) => p.role === 'progressbar');

it('keeps the empty voucher status when the previous bonus request finishes late', async () => {
  const pending = Promise.withResolvers<{ items: ClientLoyaltyCard[] }>();
  const loyalty = vi.fn(() => pending.promise);
  await openWallet('bonuses', { loyalty, vouchers: async () => ({ items: [], orders: [] }) });
  expect(loyalty).toHaveBeenCalledOnce();
  await act(async () => tab(words.vouchers).onPress?.());
  expect(texts()).toContain(words.empty);
  await act(async () => pending.resolve({ items: [card] }));
  expect(tab(words.vouchers).accessibilityState?.selected).toBe(true);
  expect([...mounted]).toContainEqual(
    expect.objectContaining({ role: 'status', children: words.empty }),
  );
  expect(texts()).not.toContain(card.organization.name);
  expect(bars()).toHaveLength(0);
});

it('switches from zero bonuses back to a pending voucher and preserves a one-grosz difference on expiry', async () => {
  const pending = Promise.withResolvers<Awaited<ReturnType<ClientApi['vouchers']>>>();
  const vouchers = vi.fn(() => pending.promise);
  await openWallet('vouchers', { vouchers, loyalty: async () => ({ items: [card] }) });
  expect(texts()).not.toContain(words.empty);
  await act(async () => tab(words.bonuses).onPress?.());
  expect(tab(words.bonuses).accessibilityState?.selected).toBe(true);
  expect(texts()).toContain('0 zł');
  expect(texts()).not.toContain(words.canSpend);
  expect(bars()).toHaveLength(1);
  expect(bars()[0]?.['aria-valuenow']).toBe(0);
  expect(normalize(bars()[0]?.accessibilityLabel)).toBe('Zebrane: 0 zł z 100 000,01 zł');

  await act(async () => tab(words.vouchers).onPress?.());
  expect(vouchers).toHaveBeenCalledOnce();
  expect(bars()).toHaveLength(0);
  expect(texts()).not.toContain(words.empty);
  await act(async () => pending.resolve({ items: [expired], orders: [] }));
  expect(texts()).toContain(pl.voucherCheck.statusExpired);
  expect(texts()).toContain('1 000 000 zł');
  expect(texts()).not.toContain(pl.voucherCheck.remaining);
  expect(bars()).toHaveLength(1);
  expect(normalize(bars()[0]?.accessibilityLabel)).toBe(
    `${pl.voucherCheck.remaining}: 1 000 000 zł z 1 000 000,01 zł`,
  );
  expect(bars()[0]?.['aria-valuenow']).toBeGreaterThan(99.99);
  expect(bars()[0]?.['aria-valuenow']).toBeLessThan(100);
});
