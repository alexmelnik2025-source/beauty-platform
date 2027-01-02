import React, {
  act,
  createElement as h,
  useLayoutEffect,
  type ReactNode,
  type ReactElement,
} from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BusinessApi } from '../src/api';
import type { NewsRow } from '../src/notifications';
import { NotificationsScreen } from '../src/screens/NotificationsScreen';
import { ru as t } from '../src/locales/ru';
import { StyleSheet } from 'react-native';

const viewport = { width: 320, height: 640, fontScale: 2, scale: 1 };

type Control = {
  accessibilityLabel?: string;
  onPress?: () => void | Promise<void>;
  children?: ReactNode;
  role?: string;
  numberOfLines?: number;
  allowFontScaling?: boolean;
  maxFontSizeMultiplier?: number;
  style?: object | ((state: { pressed: boolean }) => object);
};
const controls = new Set<Control>();
function useControl(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
}
function ControlView(props: Control) {
  useControl(props);
  return props.children;
}
function Leaf(props: Control) {
  useControl(props);
  return null;
}
let rows: NewsRow[];
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => viewport,
  View: ControlView,
  ActivityIndicator: () => null,
  Text: Leaf,
  Pressable: ControlView,
  AppState: { addEventListener: () => ({ remove: vi.fn() }) },
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  FlatList: (props: {
    data: NewsRow[];
    ListHeaderComponent: ReactNode;
    ListFooterComponent: ReactNode;
    ListEmptyComponent?: ReactNode;
    renderItem: (row: { item: NewsRow }) => ReactElement;
  }) => {
    rows = props.data;
    // Keep only the last row mounted, like a small window at the end of the list.
    const item = rows.at(-1);
    return h(
      React.Fragment,
      null,
      props.ListHeaderComponent,
      item ? props.renderItem({ item }) : props.ListEmptyComponent,
      props.ListFooterComponent,
    );
  },
}));
vi.mock('../src/screens/StaffAlertSettingsSection', () => ({
  StaffAlertSettingsSection: () => null,
}));
vi.mock('../src/screens/NoticeIcon', () => ({ NoticeIcon: () => null }));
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

function page(locationId: string, start: number, count = 100) {
  return Array.from({ length: count }, (_, i) => ({
    id: String(start + i),
    organizationId: 'org',
    type: 'shop.future_event',
    appointmentId: 'private-id',
    createdAt: '2026-01-01T10:00:00Z',
    read: false,
    data: { locationId, customerName: 'Private name' },
  }));
}
async function mount(
  locationId: string,
  authed: ReturnType<typeof vi.fn>,
  markNotificationsRead = vi.fn(),
) {
  const api = {
    authed,
    markNotificationsRead,
    openVisits: async () => ({ total: 0, days: [], visits: [] }),
    unreadNotifications: async () => ({ unread: 0 }),
  } as unknown as BusinessApi;
  await act(async () =>
    root.render(
      h(NotificationsScreen, {
        api,
        t,
        locale: 'ru',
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
function styleOf(control?: Control) {
  const style = control?.style;
  return StyleSheet.flatten(typeof style === 'function' ? style({ pressed: false }) : style);
}

function button(label: string) {
  return [...controls].find((c) => c.onPress && c.accessibilityLabel === label);
}
async function press(label: string) {
  const control = button(label);
  expect(control).toBeDefined();
  await act(async () => {
    await control!.onPress!();
  });
}
function textNode(label: string) {
  return [...controls].find((c) => c.children === label);
}
function unreadIds() {
  return rows.flatMap((row) => ('notice' in row && !row.notice.read ? [row.notice.id] : []));
}
it('waits for the final cursor before announcing no news when every page belongs to another salon', async () => {
  const get = vi
    .fn()
    .mockResolvedValueOnce(page('other', 0))
    .mockResolvedValueOnce(page('other', 100, 1));
  await mount('empty', get);
  expect(rows).toEqual([]);
  expect(textNode(t.notifications.empty)).toBeUndefined();
  await press(t.history.more);
  expect(get.mock.calls[1]?.[1]).toContain('before=99');
  expect(textNode(t.notifications.empty)?.role).toBe('status');
  expect(button(t.history.more)).toBeUndefined();
  expect(button(t.notifications.readAll)).toBeUndefined();
});

it('keeps confirmed batches read and retries only outstanding IDs after a middle batch fails', async () => {
  const pages = [page('many', 0), page('many', 100), page('many', 200, 15)];
  const get = vi
    .fn()
    .mockResolvedValueOnce(pages[0])
    .mockResolvedValueOnce(pages[1])
    .mockResolvedValueOnce(pages[2]);
  const mark = vi
    .fn()
    .mockResolvedValueOnce({})
    .mockRejectedValueOnce(new Error())
    .mockResolvedValue({});
  await mount('many', get, mark);
  await press(t.history.more);
  await press(t.history.more);
  const ids = pages.flat().map((n) => n.id);
  expect(unreadIds()).toEqual(ids);
  await press(t.notifications.readAll);
  expect(mark.mock.calls).toEqual([[{ ids: ids.slice(0, 100) }], [{ ids: ids.slice(100, 200) }]]);
  expect(unreadIds()).toEqual(ids.slice(100));
  expect(textNode(t.error.network)?.role).toBe('alert');
  await press(t.retry);
  expect(mark.mock.calls.slice(2)).toEqual([
    [{ ids: ids.slice(100, 200) }],
    [{ ids: ids.slice(200) }],
  ]);
  expect(unreadIds()).toEqual([]);
  expect(textNode(t.error.network)).toBeUndefined();
  expect(button(t.notifications.readAll)).toBeUndefined();
  expect(get).toHaveBeenCalledTimes(3);
});

it('keeps an unknown shop alert and bulk retry readable at 320 px and 200% font', async () => {
  const mark = vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValue({});
  await mount('narrow', vi.fn().mockResolvedValue(page('narrow', 0, 1)), mark);
  await press(t.notifications.readAll);
  const unknown = t.notifications.alerts.unknown;
  const alert = [...controls].find((c) => c.accessibilityLabel?.includes(unknown));
  expect(alert?.accessibilityLabel).toContain(t.notifications.unread);
  expect(alert?.accessibilityLabel).not.toMatch(
    /Private name|private-id|undefined|shop\.future_event/,
  );
  const titleRow = [...controls].find((c) =>
    React.Children.toArray(c.children).some(
      (child) => React.isValidElement<Control>(child) && child.props.children === unknown,
    ),
  );
  expect(styleOf(titleRow)).toMatchObject({ flexWrap: 'wrap' });
  expect(styleOf(textNode(unknown))).toMatchObject({
    flexShrink: 1,
    minWidth: 0,
  });
  for (const label of [unknown, t.notifications.readAll, t.error.network, t.retry]) {
    const node = textNode(label)!;
    expect(node).toBeDefined();
    expect(node.numberOfLines).toBeUndefined();
    expect(node.allowFontScaling).not.toBe(false);
    if (node.maxFontSizeMultiplier)
      expect(node.maxFontSizeMultiplier).toBeGreaterThanOrEqual(viewport.fontScale);
  }
  for (const label of [t.notifications.readAll, t.retry]) {
    const style = styleOf(button(label));
    expect(style).toMatchObject({ maxWidth: '100%' });
    expect(style).not.toHaveProperty('height');
  }
  await press(t.retry);
  const read = [...controls].find(
    (c) => c.role === 'listitem' && c.accessibilityLabel?.includes(unknown),
  );
  expect(read?.accessibilityLabel).toContain(unknown);
  expect(read?.accessibilityLabel).not.toContain(t.notifications.unread);
});
