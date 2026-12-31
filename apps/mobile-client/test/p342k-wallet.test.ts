import { act, createElement, type ReactNode } from 'react';
import { Text } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientApi, type ClientLoyaltyCard, type ClientVoucher } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { Button } from '../src/ui';
import { BonusesView } from '../src/screens/BonusesView';
import { VouchersView } from '../src/screens/VouchersView';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  Platform: { OS: 'android' },
  StyleSheet: { create: (styles: unknown) => styles },
  Text: vi.fn(() => null),
  View: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../src/ui', () => ({
  Card: ({ children }: { children: ReactNode }) => children,
  Pressable: vi.fn(() => null),
  FieldInput: vi.fn(() => null),
  Button: vi.fn(() => null),
  ErrorText: vi.fn(() => null),
  colors: {},
}));
// The leaf controls render no DOM. React still owns effects, updates and unmounting.
const { createRoot } = await vi.importActual<{
  createRoot(container: unknown): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
function createTestRoot() {
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  return createRoot(
    Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument }),
  );
}
let root: ReturnType<typeof createTestRoot>;
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
  root = createTestRoot();
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const t = DICTIONARIES.pl;
const labels = () => vi.mocked(Text).mock.calls.map(([p]) => p.children);
it('shows the December 31 points deadline and expires the coupon at midnight in the open wallet', async () => {
  // The phone and salon share a time zone here.
  const end = new Date(2027, 0, 1);
  vi.useFakeTimers().setSystemTime(end.getTime() - 1);
  const card: ClientLoyaltyCard = {
    organization: { id: 'studio', name: 'Studio' },
    currency: 'PLN',
    bookingSlug: null,
    enabled: true,
    mode: 'points',
    balance: 5,
    lifetimeEarned: 5,
    earning: {
      stampsPerVisit: 0,
      pointsPerUnit: 1,
      spendUnitGrosze: 100,
      minSpendGrosze: 0,
      pointsValidityDays: null,
    },
    next: null,
    tier: null,
    rewards: [],
    bonuses: [],
    history: [
      {
        id: 'earned',
        type: 'earn',
        points: 5,
        balanceAfter: 5,
        serviceName: null,
        createdAt: new Date(2026, 11, 1, 12).toISOString(),
        expiresAt: new Date(end.getTime() - 1).toISOString(),
      },
    ],
    coupons: [
      {
        id: 'coupon',
        code: 'WINTER',
        name: 'Winter',
        kind: 'discount_percent',
        discountPercent: 10,
        freeServiceName: null,
        serviceNames: [],
        status: 'active',
        expiresAt: end.toISOString(),
        usedAt: null,
        createdAt: '2026-12-01T12:00:00Z',
      },
    ],
  };
  await act(async () =>
    root.render(createElement(BonusesView, { t, locale: 'pl', items: [card], onBook: vi.fn() })),
  );
  expect(labels()).toContain(t.bonuses.coupon.active);
  expect(labels()).toContain(fill(t.bonuses.validUntil, { date: '31 gru 2026' }));
  const history = vi.mocked(Button).mock.calls.find(([p]) => p.label === t.bonuses.showHistory);
  await act(async () => {
    history![0].onPress();
  });
  expect(labels()).toContainEqual([
    '1 gru 2026',
    ' · ' + fill(t.bonuses.validUntil, { date: '31 gru 2026' }),
  ]);
  vi.mocked(Text).mockClear();
  await act(async () => {
    vi.advanceTimersByTime(1);
  });
  expect(labels()).toContain(t.bonuses.coupon.expired);
});

it('keeps December 31 on the gift card when the salon reports it expired on January 1', async () => {
  const api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
  const voucher: ClientVoucher = {
    id: 'v',
    code: 'ABCD1234',
    salonName: 'Studio',
    currency: 'PLN',
    amountGrosze: 5000,
    balanceGrosze: 3000,
    status: 'active',
    soldDate: '2026-12-01',
    validUntil: '2026-12-31',
    gift: null,
    canGive: false,
    orderId: null,
    uses: [],
  };
  const show = (status: ClientVoucher['status']) =>
    act(async () =>
      root.render(
        createElement(VouchersView, {
          api,
          t,
          locale: 'pl',
          items: [{ ...voucher, status }],
          onAdded: vi.fn(),
          onBuy: vi.fn(),
          onOrder: vi.fn(),
          onSessionEnded: vi.fn(),
        }),
      ),
    );
  const deadline = fill(t.voucherCheck.validUntil, { date: '31.12.2026' });
  vi.useFakeTimers().setSystemTime(new Date('2026-12-31T23:59:59.999+01:00'));
  await show('active');
  expect(labels()).toContain(t.voucherCheck.remaining);
  expect(labels().flat()).toContain(deadline);
  vi.mocked(Text).mockClear();
  vi.advanceTimersByTime(1);
  await show('expired');
  expect(labels()).toContain(t.voucherCheck.statusExpired);
  expect(labels()).not.toContain(t.voucherCheck.remaining);
  expect(labels().flat()).toContain(deadline);
});
