import { createElement, useEffect, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import type { Notice } from '../src/notifications';
import { SalonReadCache } from '../src/screens/HistoryScreen';
import type { NoticeCard } from '../src/screens/NoticeCard';
import { NotificationsScreen } from '../src/screens/NotificationsScreen';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  AppState: { addEventListener: () => ({ remove: vi.fn() }) },
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
}));
vi.mock('../src/screens/NoticeDayScreen', () => ({}));
vi.mock('../src/screens/VisitScreen', () => ({}));
vi.mock('../src/screens/MyShopScreen', () => ({}));
vi.mock('../src/screens/ShopSettingsScreen', () => ({}));
vi.mock('../src/screens/SettlementScreen', () => ({}));
vi.mock('../src/screens/VouchersScreen', () => ({}));
vi.mock('../src/screens/ShopOrdersScreen', () => ({ shippingCache: { clear: vi.fn() } }));
vi.mock('../src/screens/useOpenVisits', () => ({ useOpenVisits: () => ({}) }));
const cards = new Map<string, Parameters<typeof NoticeCard>[0]>();
vi.mock('../src/screens/NoticeCard', () => ({
  NoticeCard: (props: Parameters<typeof NoticeCard>[0]) => {
    cards.set(props.notice.id, props);
    return props.title;
  },
}));
const { update } = vi.hoisted(() => ({ update: vi.fn() }));
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return {
    ...react,
    useEffect: vi.fn(react.useEffect),
    useState: (initial: unknown) => [react.useState(initial)[0], update],
  };
});
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
const t = DICTIONARIES.en;
const notice: Notice = {
  id: 'order',
  type: 'shop.order_new',
  organizationId: 'org',
  appointmentId: null,
  createdAt: '2026-12-28T12:00:00Z',
  read: true,
  data: { locationId: 'loc', date: '2026-12-28', time: '13:00' },
};
function render(notices: Notice[]) {
  vi.spyOn(SalonReadCache.prototype, 'peek').mockReturnValue({ notices });
  return renderToStaticMarkup(
    createElement(NotificationsScreen, {
      api: {} as BusinessApi,
      locale: 'en',
      t,
      timeZone: 'Europe/Warsaw',
      canChange: true,
      salon: {
        orgId: 'org',
        locationId: 'loc',
        role: 'owner',
        currency: 'PLN',
        city: '',
        locationName: 'Salon',
        orgName: 'Org',
      },
      onBack: vi.fn(),
    }),
  );
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.mocked(useEffect).mockClear();
  update.mockClear();
  cards.clear();
});

it('renders an unknown notification alongside orders when its type is missing', () => {
  const incomplete = { ...notice, id: 'unknown', type: null } as unknown as Notice;
  expect(render([incomplete, notice])).toContain(t.notifications.alerts.unknown);
  expect(cards.get('order')?.target).toEqual({ screen: 'orders' });
});

it('can open an order after tapping a shift reminder with an impossible date', () => {
  render([
    {
      ...notice,
      id: 'shift',
      type: 'settlement.reminder',
      data: { ...notice.data, date: '2026-02-30' },
    },
    notice,
  ]);
  for (const id of ['shift', 'order', 'order']) {
    const card = cards.get(id)!;
    card.open(card.notice, card.target);
  }
  expect(update.mock.calls).toEqual([[{ screen: 'orders' }]]);
});

it('updates the displayed day at Warsaw midnight while the inbox stays open', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-03-29T21:59:59Z'));
  render([{ ...notice, createdAt: '2026-03-29T21:30:00Z' }]);
  const cleanups = vi.mocked(useEffect).mock.calls.map(([effect]) => effect());
  try {
    update.mockClear();
    vi.advanceTimersByTime(999);
    expect(update).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(update).toHaveBeenCalledTimes(1);
  } finally {
    cleanups.forEach((cleanup) => cleanup?.());
  }
});
