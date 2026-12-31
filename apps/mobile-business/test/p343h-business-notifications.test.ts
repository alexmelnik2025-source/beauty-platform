import React, { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BusinessApi, Location } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { messagesChanges, messagesForm, submittedFieldsMatch } from '../src/messages';
import { OfflineError } from '../src/network';
import {
  appendInboxPage,
  newsRows,
  readInboxPage,
  type NewsRow,
  type Notice,
} from '../src/notifications';
import { NotificationsScreen } from '../src/screens/NotificationsScreen';

const salon = { orgId: 'org', locationId: 'loc' };
const t = DICTIONARIES.en;
function notice(index: number): Notice {
  return {
    id: 'n' + index,
    organizationId: salon.orgId,
    type: 'appointment.booked',
    appointmentId: null,
    read: false,
    createdAt: new Date(Date.UTC(2026, 9, 25, 2, 39 - index)).toISOString(),
    data: { locationId: salon.locationId, date: '2026-10-25', time: '13:00' },
  };
}

it('keeps 1,000 arrivals in server order across the repeated Warsaw hour and an empty final page', async () => {
  const all = Array.from({ length: 1000 }, (_, i) => notice(i));
  const authed = vi.fn(async (_method: string, path: string) => {
    const query = new URL(path, 'https://api.test').searchParams;
    const before = query.get('before');
    const start = before === null ? 0 : all.findIndex((item) => item.id === before) + 1;
    return all.slice(start, start + Number(query.get('limit')));
  });
  const api = { authed } as unknown as BusinessApi;
  let inbox = await readInboxPage(api, salon);
  for (let page = 1; page <= 10; page++) {
    expect(inbox.before).toBe('n' + (page * 100 - 1));
    const older = await readInboxPage(api, salon, inbox.before);
    if (page === 10) expect(older.notices).toEqual([]);
    inbox = appendInboxPage(inbox, older);
  }
  expect(inbox.before).toBeUndefined();
  expect(inbox.newestId).toBe('n0');
  const rows = newsRows(inbox.notices, '2026-10-25', 'Europe/Warsaw', 'en');
  const arrivals = rows.flatMap((row) => ('notice' in row ? [row] : []));
  expect(arrivals.map((row) => row.notice.id)).toEqual(all.map((item) => item.id));
  // The second page starts one minute earlier in UTC, before the clocks went back.
  expect(arrivals.slice(99, 101).map((row) => row.arrived)).toEqual(['02:00', '02:59']);
});

it('retries only the reminder interval still missing after a partial confirmation', () => {
  const saved = {
    reminderDaysBefore: 3,
    reminderHoursBefore: 24,
    waitlistHoldMinutes: 0,
  } as Location;
  const form = { ...messagesForm(saved), reminderDaysOn: false, reminderHoursBefore: 2 };
  const patch = { reminderDaysBefore: 0, reminderHoursBefore: 2 };
  expect(messagesChanges(saved, form)).toEqual({ changes: patch });
  const partial = { ...saved, reminderDaysBefore: 0 };
  expect(submittedFieldsMatch(partial, patch)).toBe(false);
  expect(messagesChanges(partial, form)).toEqual({ changes: { reminderHoursBefore: 2 } });
  const confirmed = { ...partial, ...patch };
  expect(submittedFieldsMatch(confirmed, patch)).toBe(true);
  expect(messagesChanges(confirmed, form)).toEqual({ changes: {} });
});

const actions = new Map<string, () => void>();
let visible: Notice[] = [];
let refresh: () => void;
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  AppState: { addEventListener: () => ({ remove: vi.fn() }) },
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  FlatList: ({
    data,
    ListHeaderComponent,
    onRefresh,
  }: {
    data: NewsRow[];
    ListHeaderComponent: ReactNode;
    onRefresh: () => void;
  }) => {
    refresh = onRefresh;
    visible = data.flatMap((row) => ('notice' in row ? [row.notice] : []));
    actions.clear();
    function collect(node: ReactNode) {
      React.Children.forEach(node, (child) => {
        if (
          !React.isValidElement<{
            children?: ReactNode;
            label?: string;
            onPress?: () => void;
            disabled?: boolean;
          }>(child)
        )
          return;
        const { label, onPress, disabled, children } = child.props;
        if (label && onPress && !disabled) actions.set(label, onPress);
        collect(children);
      });
    }
    collect(ListHeaderComponent);
    return null;
  },
}));
vi.mock('../src/screens/NoticeDayScreen', () => ({}));
vi.mock('../src/screens/VisitScreen', () => ({}));
vi.mock('../src/screens/MyShopScreen', () => ({}));
vi.mock('../src/screens/ShopSettingsScreen', () => ({}));
vi.mock('../src/screens/SettlementScreen', () => ({}));
vi.mock('../src/screens/VouchersScreen', () => ({}));
vi.mock('../src/screens/ShopOrdersScreen', () => ({ shippingCache: { clear: vi.fn() } }));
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
});
const noVisits = { total: 0, days: [], visits: [] };
async function mount(overrides: object, locationId = salon.locationId) {
  const api = {
    unreadNotifications: async () => ({ unread: 0 }),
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
        showSalon: true,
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

it('keeps visible notices unread offline and retries read-all after the unseen list empties', async () => {
  const page = Array.from({ length: 100 }, (_, i) => ({ ...notice(i), read: i > 1 }));
  const authed = vi
    .fn()
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce([notice(100)])
    .mockResolvedValueOnce([]);
  const markNotificationsRead = vi
    .fn()
    .mockResolvedValueOnce({ updated: 1 })
    .mockRejectedValueOnce(new OfflineError())
    .mockResolvedValue({ updated: 2 });
  await mount({ authed, markNotificationsRead });
  await act(async () => actions.get(t.notifications.readAll)!());
  expect(visible.filter((item) => !item.read).map((item) => item.id)).toEqual(['n0', 'n1']);
  expect(markNotificationsRead.mock.calls).toEqual([[{ ids: ['n100'] }], [{ ids: ['n0', 'n1'] }]]);
  const retry = actions.get(t.retry)!;
  await act(async () => {
    retry();
    retry();
  });
  expect(authed.mock.calls.slice(1).map((call) => call[1])).toEqual(
    Array(2).fill('/v1/me/notifications?limit=100&locationId=loc&before=n99&unreadOnly=true'),
  );
  expect(markNotificationsRead).toHaveBeenCalledTimes(3);
  expect(markNotificationsRead).toHaveBeenLastCalledWith({ ids: ['n0', 'n1'] });
  expect(visible).toHaveLength(100);
  expect(visible.every((item) => item.read)).toBe(true);
  expect(actions.has(t.retry)).toBe(false);
  expect(actions.has(t.notifications.readAll)).toBe(false);
});

it('removes stale rows and the read-all action when a refresh returns an empty inbox', async () => {
  const item = notice(0);
  const locationId = 'emptied';
  const authed = vi
    .fn()
    .mockResolvedValueOnce([{ ...item, data: { ...item.data, locationId } }])
    .mockResolvedValueOnce([]);
  await mount({ authed }, locationId);
  expect(visible.map((row) => row.id)).toEqual([item.id]);
  expect(actions.has(t.notifications.readAll)).toBe(true);
  await act(async () => refresh());
  expect(visible).toEqual([]);
  expect(actions.has(t.notifications.readAll)).toBe(false);
  expect(actions.has(t.retry)).toBe(false);
});
