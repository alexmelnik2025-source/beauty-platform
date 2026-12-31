import React, { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BusinessApi } from '../src/api';
import { en as t } from '../src/locales/en';
import { NotificationsScreen } from '../src/screens/NotificationsScreen';
import { StaffAlertSettingsSection } from '../src/screens/StaffAlertSettingsSection';
import { alertSettingsWords } from '../src/screens/staffAlertSettingsWords';

type Item = {
  label?: string;
  accessibilityLabel?: string;
  accessibilityRole?: string;
  accessibilityState?: { checked: boolean; disabled: boolean };
  onPress?: () => void;
  style?: { flex?: number; minWidth?: number; flexWrap?: string };
  children?: ReactNode;
  numberOfLines?: number;
  allowFontScaling?: boolean;
};
function inspect(node: ReactNode): Item[] {
  return React.Children.toArray(node).flatMap((child) =>
    React.isValidElement<Item>(child) ? [child.props, ...inspect(child.props.children)] : [],
  );
}
let controls: Item[];
let list: {
  accessibilityLabel: string;
  onRefresh: () => void;
  ListHeaderComponent: ReactNode;
  ListEmptyComponent?: React.ReactElement<{ children: ReactNode; role: string }>;
};
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  AppState: { addEventListener: () => ({ remove: vi.fn() }) },
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  FlatList: (props: typeof list) => {
    list = props;
    controls = inspect(props.ListHeaderComponent);
    return null;
  },
}));
vi.mock('../src/ui', async (original) => ({
  ...(await original<typeof import('../src/ui')>()),
  Card: ({ children }: Item) => {
    controls = inspect(children);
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
});

function setup(overrides: object) {
  const api = {
    openVisits: async () => ({ total: 0, days: [], visits: [] }),
    ...overrides,
  } as unknown as BusinessApi;
  const salon = {
    orgId: 'org',
    locationId: 'loc',
    role: 'owner' as const,
    currency: 'PLN',
    city: '',
    locationName: 'Salon',
    orgName: 'Org',
  };
  const props = {
    api,
    salon,
    t,
    locale: 'en' as const,
    timeZone: 'Europe/Warsaw',
    canChange: true,
    onBack: vi.fn(),
  };
  return {
    inbox: () => act(async () => root.render(createElement(NotificationsScreen, props))),
    settings: () => act(async () => root.render(createElement(StaffAlertSettingsSection, props))),
  };
}
const find = (label: string) => controls.find((c) => (c.label ?? c.accessibilityLabel) === label);
async function press(label: string, times = 1) {
  const tap = find(label)!.onPress!;
  await act(async () => {
    for (let i = 0; i < times; i++) tap();
  });
}
const words = alertSettingsWords.en;
const partial = {
  version: 1,
  lowStock: true,
  morningSummary: false,
  awaitingApprovalHours: 4,
  tillDifferenceGrosze: 500,
};

it('retries empty settings once and preserves other edits across two batched switch presses', async () => {
  const read = vi.fn().mockResolvedValueOnce(null).mockResolvedValue(partial);
  const write = vi
    .fn()
    .mockRejectedValueOnce(new Error())
    .mockResolvedValue({ ...partial, version: 2, lowStock: false });
  await setup({ getStaffAlertSettings: read, saveStaffAlertSettings: write }).settings();
  await press(words.title);
  expect(find(words.save)).toBeUndefined();
  await press(t.retry, 2);
  expect(read).toHaveBeenCalledTimes(2);
  expect(find(words.shopOrders)).toBeUndefined();
  await press(words.lowStock);
  await press(words.morningSummary, 2);
  expect(find(words.morningSummary)?.accessibilityState?.checked).toBe(false);
  await press(words.save, 2);
  expect(write).toHaveBeenCalledTimes(1);
  await press(t.retry);
  expect(write).toHaveBeenLastCalledWith('org', 'loc', { version: 1, lowStock: false });
  expect(controls.some((c) => c.children === words.saved)).toBe(true);
});

it('keeps switch labels scalable and choices wrapping on narrow screens', async () => {
  await setup({ getStaffAlertSettings: async () => partial }).settings();
  await press(words.title);
  const toggle = find(words.morningSummary)!;
  expect(toggle.accessibilityRole).toBe('switch');
  expect(toggle.accessibilityState).toEqual({ checked: false, disabled: false });
  const label = inspect(toggle.children)[0]!;
  expect(label.style).toMatchObject({ flex: 1, minWidth: 0 });
  expect(label.numberOfLines).toBeUndefined();
  expect(label.allowFontScaling).not.toBe(false);
  expect(controls.some((c) => c.style?.flexWrap === 'wrap')).toBe(true);
});

const page = Array.from({ length: 100 }, (_, i) => ({
  id: String(i),
  organizationId: 'org',
  data: { locationId: 'loc' },
  read: true,
  type: 'booking.created',
  createdAt: '2026-12-30T12:00:00Z',
}));
it('ignores a late unread count for a replaced page even when both pages have a cursor', async () => {
  let finish!: (value: { unread: number }) => void;
  const old = new Promise((resolve) => {
    finish = resolve;
  });
  const count = vi.fn().mockReturnValueOnce(old).mockResolvedValue({ unread: 0 });
  await setup({ authed: async () => page, unreadNotifications: count }).inbox();
  await act(async () => list.onRefresh());
  await act(async () => finish({ unread: 2 }));
  expect(find(t.notifications.readAll)).toBeUndefined();
  expect(count).toHaveBeenCalledTimes(2);
});

it('does not coerce a malformed unread count to a positive number', async () => {
  await setup({
    authed: async () => page,
    unreadNotifications: async () => ({ unread: '2' }),
  }).inbox();
  expect(find(t.notifications.readAll)).toBeUndefined();
});

it('rechecks an incomplete newest row before announcing a cached empty inbox', async () => {
  const authed = vi
    .fn()
    .mockResolvedValueOnce([])
    .mockRejectedValueOnce(new Error())
    .mockResolvedValue([]);
  const { inbox } = setup({ authed, notifications: async () => [{}] });
  await inbox();
  expect(list.accessibilityLabel).toBe(t.notifications.title);
  await act(async () => root.render(null));
  await inbox();
  expect(list.ListEmptyComponent).toBeUndefined();
  await press(t.retry, 2);
  expect(authed).toHaveBeenCalledTimes(3);
  expect(list.ListEmptyComponent?.props).toMatchObject({
    role: 'status',
    children: t.notifications.empty,
  });
});

it('ignores a late settings response after leaving and reopening the section', async () => {
  let finish!: (value: typeof partial) => void;
  const old = new Promise((resolve) => {
    finish = resolve;
  });
  const read = vi
    .fn()
    .mockReturnValueOnce(old)
    .mockResolvedValue({ ...partial, lowStock: false });
  const { settings } = setup({ getStaffAlertSettings: read });
  await settings();
  await press(words.title);
  await act(async () => root.render(null));
  await settings();
  await press(words.title);
  await act(async () => finish(partial));
  expect(find(words.lowStock)?.accessibilityState?.checked).toBe(false);
});
