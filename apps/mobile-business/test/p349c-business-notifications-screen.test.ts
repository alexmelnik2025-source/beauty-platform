import React, { act, createElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BusinessApi, OpenVisits } from '../src/api';
import { en as t } from '../src/locales/en';
import type { NewsRow, Notice } from '../src/notifications';
import type { NoticeCard } from '../src/screens/NoticeCard';
import { NotificationsScreen } from '../src/screens/NotificationsScreen';

type Card = Parameters<typeof NoticeCard>[0];
type ElementProps = {
  children?: ReactNode;
  label?: string;
  onPress?: () => void;
  role?: string;
  style?: { flexWrap?: string; flexShrink?: number };
  accessibilityLiveRegion?: string;
};
let list: {
  data: NewsRow[];
  accessibilityLabel: string;
  ListHeaderComponent: ReactNode;
  ListEmptyComponent?: ReactElement<ElementProps>;
  ListFooterComponent: ReactElement<ElementProps>;
  keyExtractor: (item: NewsRow) => string;
  renderItem: (row: { item: NewsRow }) => ReactElement;
};
const cards = new Map<string, Card>();
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  AppState: { addEventListener: () => ({ remove: vi.fn() }) },
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  FlatList: (props: typeof list) => {
    list = props;
    return props.data.flatMap((item) =>
      'notice' in item
        ? [React.cloneElement(props.renderItem({ item }), { key: props.keyExtractor(item) })]
        : [],
    );
  },
}));
vi.mock('../src/screens/NoticeCard', () => ({
  NoticeCard: (props: Card) => {
    cards.set(props.notice.id, props);
    return null;
  },
}));
vi.mock('../src/screens/NoticeDayScreen', () => ({}));
vi.mock('../src/screens/VisitScreen', () => ({}));
vi.mock('../src/screens/MyShopScreen', () => ({}));
vi.mock('../src/screens/ShopSettingsScreen', () => ({}));
vi.mock('../src/screens/SettlementScreen', () => ({}));
vi.mock('../src/screens/VouchersScreen', () => ({}));
vi.mock('../src/screens/ShopOrdersScreen', () => ({}));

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
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const noVisits = { total: 0, days: [], visits: [] };
async function mount(locationId: string, overrides: object) {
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
          locationId,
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

function notice(locationId: string, id: string): Notice {
  return {
    id,
    type: 'appointment.booked',
    appointmentId: 'visit',
    organizationId: 'org',
    read: false,
    createdAt: '2025-01-01T10:00:00Z',
    data: { locationId, date: '2025-01-01', time: '11:00' },
  };
}

function elements(node: ReactNode): ElementProps[] {
  return React.Children.toArray(node).flatMap((child): ElementProps[] =>
    React.isValidElement<ElementProps>(child)
      ? [child.props, ...(child.props.children ? elements(child.props.children) : [])]
      : [],
  );
}
function more() {
  return elements(list.ListFooterComponent).find((item) => item.label === t.history.more)?.onPress;
}
function ids() {
  return list.data.flatMap((row) => ('notice' in row ? [row.notice.id] : []));
}

it('waits for open visits before announcing an empty inbox to screen readers', async () => {
  const visits = deferred<OpenVisits>();
  await mount('empty', { openVisits: () => visits.promise });
  expect(list.ListEmptyComponent?.props.children).not.toBe(t.notifications.empty);
  await act(async () => visits.resolve(noVisits));
  expect(list.accessibilityLabel).toBe(t.notifications.title);
  expect(list.ListEmptyComponent?.props).toMatchObject({
    role: 'status',
    accessibilityLiveRegion: 'polite',
    children: t.notifications.empty,
  });
  expect(more()).toBeUndefined();
});

it('lets the title shrink and the read-all action wrap for narrow screens with large text', async () => {
  await mount('narrow', { authed: async () => [notice('narrow', 'unread')] });
  const header = elements(list.ListHeaderComponent);
  const row = header.find(({ children }) =>
    React.Children.toArray(children).some(
      (child) =>
        React.isValidElement<ElementProps>(child) && child.props.label === t.notifications.readAll,
    ),
  );
  expect(row?.style?.flexWrap).toBe('wrap');
  const title = elements(row?.children).find(
    ({ children }) =>
      React.isValidElement<ElementProps>(children) &&
      children.props.children === t.notifications.title,
  );
  expect(title?.style?.flexShrink).toBe(1);
});

it('appends overlapping pages in order and keeps the confirmed read at the boundary', async () => {
  const page = Array.from({ length: 100 }, (_, i) => notice('many', String(i)));
  const authed = vi
    .fn()
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce([{ ...page[99]!, read: true }, notice('many', '100')]);
  await mount('many', { authed });
  expect(ids()).toEqual(page.map((item) => item.id));
  await act(async () => more()!());
  expect(ids()).toEqual([...page.map((item) => item.id), '100']);
  expect(cards.get('99')?.notice.read).toBe(true);
  expect(more()).toBeUndefined();
});

it('labels an unfamiliar event and marks it read without opening its appointment', async () => {
  const event = { ...notice('future', 'new'), type: 'appointment.future' };
  const markNotificationsRead = vi.fn().mockResolvedValue({});
  await mount('future', { authed: async () => [event], markNotificationsRead });
  const card = cards.get(event.id)!;
  expect(card.title).toBe(t.notifications.alerts.unknown);
  expect(card.label).toContain(t.notifications.alerts.unknown);
  expect(card.target).toBeNull();
  await act(async () => card.open(card.notice, card.target));
  expect(markNotificationsRead).toHaveBeenCalledWith({ ids: [event.id] });
  expect(cards.get(event.id)?.notice.read).toBe(true);
});

it('keeps the first page on failure and retries the same cursor once on double press', async () => {
  const page = Array.from({ length: 100 }, (_, i) => notice('retry', String(i)));
  const authed = vi
    .fn()
    .mockResolvedValueOnce(page)
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce([notice('retry', 'older')]);
  await mount('retry', { authed });
  await act(async () => more()!());
  expect(ids()).toEqual(page.map((item) => item.id));
  expect(elements(list.ListFooterComponent).map((item) => item.children)).toContain(
    t.error.network,
  );
  const retry = more()!;
  await act(async () => {
    retry();
    retry();
  });
  expect(authed.mock.calls.map((call) => call[1])).toEqual([
    '/v1/me/notifications?limit=100',
    '/v1/me/notifications?limit=100&before=99',
    '/v1/me/notifications?limit=100&before=99',
  ]);
  expect(ids().at(-1)).toBe('older');
  expect(elements(list.ListFooterComponent).map((item) => item.children)).not.toContain(
    t.error.network,
  );
  expect(more()).toBeUndefined();
});

it('discards a late first page after leaving so reopening fetches fresh news', async () => {
  const pending = deferred<Notice[]>();
  const authed = vi
    .fn()
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce([notice('late', 'fresh')]);
  await mount('late', { authed });
  const signal = authed.mock.calls[0]![3] as AbortSignal;
  await act(async () => root.render(null));
  expect(signal.aborted).toBe(true);
  await act(async () => pending.resolve([notice('late', 'stale')]));
  await mount('late', { authed });
  expect(authed).toHaveBeenCalledTimes(2);
  expect(ids()).toEqual(['fresh']);
});
