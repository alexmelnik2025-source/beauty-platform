import React, { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BusinessApi, OpenVisits } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import type { NewsRow, Notice } from '../src/notifications';
import type { NoticeCard } from '../src/screens/NoticeCard';
import { OpenVisitsCard } from '../src/screens/OpenVisitsScreen';
import { NotificationsScreen } from '../src/screens/NotificationsScreen';

type Card = Parameters<typeof NoticeCard>[0];
const cards = new Map<string, Card>();
const visit = vi.fn((_props: { id: string }) => null);
let empty: ReactNode;
let openVisitsList: OpenVisits | undefined;
let retry: (() => void) | undefined;
const t = DICTIONARIES.en;

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  AppState: { addEventListener: () => ({ remove: vi.fn() }) },
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  FlatList: (props: {
    data: NewsRow[];
    ListHeaderComponent: ReactNode;
    ListEmptyComponent?: React.ReactElement<{ children?: ReactNode }>;
    renderItem: (row: { item: NewsRow }) => React.ReactElement;
  }) => {
    empty = props.data.length ? undefined : props.ListEmptyComponent?.props.children;
    retry = undefined;
    openVisitsList = undefined;
    function inspect(node: ReactNode) {
      React.Children.forEach(node, (child) => {
        if (
          !React.isValidElement<{
            children?: ReactNode;
            list?: OpenVisits;
            label?: string;
            onPress?: () => void;
          }>(child)
        )
          return;
        if (child.type === OpenVisitsCard) openVisitsList = child.props.list;
        if (child.props.label === t.retry) retry = child.props.onPress;
        inspect(child.props.children);
      });
    }
    inspect(props.ListHeaderComponent);
    return props.data.flatMap((item) =>
      'notice' in item
        ? [React.cloneElement(props.renderItem({ item }), { key: item.notice.id })]
        : [],
    );
  },
}));
vi.mock('../src/screens/NoticeDayScreen', () => ({}));
vi.mock('../src/screens/VisitScreen', () => ({
  VisitScreen: (props: { id: string }) => visit(props),
}));
vi.mock('../src/screens/MyShopScreen', () => ({}));
vi.mock('../src/screens/ShopSettingsScreen', () => ({}));
vi.mock('../src/screens/SettlementScreen', () => ({}));
vi.mock('../src/screens/VouchersScreen', () => ({}));
vi.mock('../src/screens/ShopOrdersScreen', () => ({}));
vi.mock('../src/screens/NoticeCard', () => ({
  NoticeCard: (props: Card) => {
    cards.set(props.notice.id, props);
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
  vi.unstubAllGlobals();
  cards.clear();
  visit.mockClear();
});

const noVisits = { total: 0, days: [], visits: [] };
async function mount(overrides: object) {
  const api = {
    authed: async () => [],
    openVisits: async () => noVisits,
    ...overrides,
  } as unknown as BusinessApi;
  await act(async () =>
    root.render(
      createElement(NotificationsScreen, {
        api,
        t,
        locale: 'en',
        timeZone: 'Europe/Warsaw',
        canChange: true,
        onBack: vi.fn(),
        salon: {
          orgId: 'org',
          locationId: 'loc',
          role: 'owner',
          currency: 'PLN',
          city: '',
          locationName: 'Salon',
          orgName: 'Org',
        },
      }),
    ),
  );
}

it('retries a failed inbox once on double tap and announces an empty result only after success', async () => {
  const authed = vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValue([]);
  await mount({ authed });
  expect(empty).toBeUndefined();
  const press = retry!;
  await act(async () => {
    press();
    press();
  });
  expect(authed).toHaveBeenCalledTimes(2);
  expect(retry).toBeUndefined();
  expect(empty).toBe(t.notifications.empty);
});

it('keeps the empty inbox visible when only the separate open visits request fails', async () => {
  await mount({ openVisits: vi.fn().mockRejectedValue(new Error()) });
  expect(empty).toBe(t.notifications.empty);
});

it('hides the empty message when the open visits card has work to show', async () => {
  const date = '2026-12-29';
  const list: OpenVisits = {
    total: 1,
    days: [{ date, count: 1 }],
    visits: [
      {
        date,
        time: '13:00',
        appointmentId: 'visit',
        customerName: 'Ada',
        staffName: 'Eva',
        serviceName: 'Cut',
      },
    ],
  };
  await mount({ openVisits: async () => list });
  expect(openVisitsList).toEqual(list);
  expect(empty).toBeUndefined();
});

it('retries only the read receipt for a deleted visit and still opens the next visit', async () => {
  const deleted: Notice = {
    id: 'deleted',
    type: 'appointment.booked',
    appointmentId: null,
    organizationId: 'org',
    read: false,
    createdAt: '2026-12-29T12:00:00Z',
    data: { locationId: 'loc', date: '2026-12-29', time: '13:00' },
  };
  const existing = { ...deleted, id: 'next', appointmentId: 'visit', read: true };
  const markNotificationsRead = vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValue({});
  await mount({ authed: async () => [deleted, existing], markNotificationsRead });
  const card = cards.get(deleted.id)!;
  await act(async () => card.open(card.notice, card.target));
  expect(visit).not.toHaveBeenCalled();
  const failed = cards.get(deleted.id)!;
  expect(failed.error).toBeTruthy();
  await act(async () => {
    await Promise.all([failed.retry(deleted.id), failed.retry(deleted.id)]);
  });
  expect(markNotificationsRead.mock.calls).toEqual([
    [{ ids: ['deleted'] }],
    [{ ids: ['deleted'] }],
  ]);
  expect(cards.get(deleted.id)?.notice.read).toBe(true);
  expect(cards.get(deleted.id)?.error).toBeNull();
  expect(visit).not.toHaveBeenCalled();
  const next = cards.get(existing.id)!;
  await act(async () => next.open(next.notice, next.target));
  expect(visit).toHaveBeenCalledWith(expect.objectContaining({ id: 'visit' }));
});
