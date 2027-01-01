import React, {
  act,
  createElement as h,
  useLayoutEffect,
  type ReactNode,
  type ReactElement,
} from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BusinessApi, type Location } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import type { NewsRow } from '../src/notifications';
import { NotificationsScreen } from '../src/screens/NotificationsScreen';
import { DrinkMenuEditor } from '../src/screens/DrinkMenuEditor';
import { SalonDraft, drinkPhotos, useSalonValue } from '../src/screens/SalonDraft';

type Control = {
  accessibilityLabel?: string;
  onPress?: () => void | Promise<void>;
  onChangeText?: (text: string) => void;
  children?: ReactNode;
  role?: string;
  numberOfLines?: number;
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
function container({ children }: Control) {
  return children;
}
const pick = vi.hoisted(() => vi.fn());
vi.mock('expo-image-picker', () => ({ launchImageLibraryAsync: pick }));
vi.mock('../src/FormScrollView', () => ({ FormGroup: container }));
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  ScrollView: container,
  Modal: container,
  KeyboardAvoidingView: container,
  View: ControlView,
  Pressable: ControlView,
  Text: Leaf,
  TextInput: Leaf,
  Image: Leaf,
  AppState: { addEventListener: () => ({ remove: vi.fn() }) },
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  FlatList: ({
    data,
    renderItem,
  }: {
    data: NewsRow[];
    renderItem: (row: { item: NewsRow }) => ReactElement;
  }) =>
    data.flatMap((item) =>
      'notice' in item ? [React.cloneElement(renderItem({ item }), { key: item.notice.id })] : [],
    ),
}));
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

const t = DICTIONARIES.pl;
const salon = {
  orgId: 'org',
  locationId: 'loc',
  role: 'owner',
  currency: 'PLN',
  city: '',
  locationName: 'Salon',
  orgName: 'Org',
} as const;

function button(part: string) {
  return [...controls].find((c) => c.onPress && c.accessibilityLabel?.includes(part));
}
async function press(part: string) {
  const target = button(part);
  expect(target, part).toBeDefined();
  await act(async () => {
    await target!.onPress!();
  });
}
const text = (value: string) => [...controls].find((c) => c.children === value);

async function inbox(type: string, overrides: object) {
  const timeZone = 'Europe/Warsaw';
  const date = '2027-01-02';
  const name = 'Aleksandra'.repeat(30);
  const event = {
    id: 'news',
    organizationId: salon.orgId,
    appointmentId: type === 'appointment.awaiting_approval' ? null : 'visit',
    type,
    read: false,
    createdAt: '2027-01-01T10:00:00Z',
    data: {
      locationId: salon.locationId,
      date,
      time: '11:00',
      customerName: name,
      serviceName: 'Cut',
    },
  };
  const markNotificationsRead = vi.fn().mockResolvedValue({});
  const api = {
    authed: async () => [event],
    openVisits: async () => ({ total: 0, days: [], visits: [] }),
    markNotificationsRead,
    ...overrides,
  } as unknown as BusinessApi;
  await act(async () =>
    root.render(
      h(NotificationsScreen, {
        api,
        salon: { ...salon },
        t,
        locale: 'pl',
        timeZone,
        canChange: true,
        onBack: vi.fn(),
      }),
    ),
  );
  return { date, name, markNotificationsRead };
}

it('opens the day from a long approval alert, retries an empty calendar and finds a later booking on return', async () => {
  const location = { timezone: 'Europe/Warsaw' };
  const calendar = vi
    .fn()
    .mockRejectedValueOnce(new Error('failed'))
    .mockResolvedValueOnce({ location, appointments: [] });
  const { date, name, markNotificationsRead } = await inbox('appointment.awaiting_approval', {
    calendar,
  });
  expect(text(name + ' · Cut')).toBeDefined();
  expect(text(name + ' · Cut')?.numberOfLines).toBeUndefined();
  await press(name);
  expect(text(t.error.network)).toBeDefined();
  expect(text(t.day.empty)).toBeUndefined();
  await press(t.retry);
  expect(text(t.day.empty)?.role).toBe('status');
  expect(button(t.retry)).toBeUndefined();
  await press(t.notifications.back);
  calendar.mockResolvedValueOnce({
    location,
    appointments: [
      {
        id: 'later',
        date,
        time: '11:00',
        customer: { name },
        service: { name: 'Cut' },
        staff: { displayName: 'Eva' },
      },
    ],
  });
  await press(name);
  expect(button('11:00, ' + name + ', Cut, Eva')).toBeDefined();
  expect(text(t.day.empty)).toBeUndefined();
  expect(calendar.mock.calls.map((args) => args.slice(0, 3))).toEqual(
    Array(3).fill(['org', 'loc', date]),
  );
  expect(markNotificationsRead.mock.calls).toEqual([[{ ids: ['news'] }]]);
});

it('turns an unknown alert into a static list item after retrying its failed receipt', async () => {
  const markNotificationsRead = vi
    .fn()
    .mockRejectedValueOnce(new Error('failed'))
    .mockResolvedValueOnce({});
  await inbox('appointment.future', { markNotificationsRead });
  const title = t.notifications.alerts.unknown;
  await press(title);
  expect(button(t.retry)?.accessibilityLabel).toContain(title);
  await press(t.retry);
  expect(markNotificationsRead.mock.calls).toEqual([[{ ids: ['news'] }], [{ ids: ['news'] }]]);
  expect(button(title)).toBeUndefined();
  expect([...controls]).toContainEqual(
    expect.objectContaining({
      role: 'listitem',
      accessibilityLabel: expect.stringContaining(title),
    }),
  );
});

it('reopens the first drink after a picker failure and pairs the retried photo with its saved ID', async () => {
  const draft = SalonDraft.restore({ name: 'Studio' } as Location, null);
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const errors = {};
  function Menu() {
    useSalonValue(draft, () => draft.values.drinkMenu);
    return h(DrinkMenuEditor, { draft, t, api, busy: false, validate: true, errors });
  }
  const photo = { uri: 'file:///tea.jpg', mimeType: 'image/jpeg' };
  pick.mockRejectedValueOnce(new Error('denied')).mockResolvedValueOnce({ assets: [photo] });
  act(() => root.render(h(Menu)));
  await press(t.salon.addDrink);
  act(() => [...controls].find((c) => c.onChangeText)!.onChangeText!(' Green\nTea '));
  const w = t.settings.questions;
  await press(w.addPhoto);
  expect(
    [...controls].some(
      (c) =>
        c.role === 'alert' && React.Children.toArray(c.children).includes(t.salon.photoNoAccess),
    ),
  ).toBe(true);
  expect(draft.values.drinkMenu[0]?.photo).toBeUndefined();
  await press(t.settings.close);
  await press(w.drink + ': Green Tea');
  await press(w.addPhoto);
  expect(button(t.salon.changeDrinkPhoto)).toBeDefined();
  expect([...controls].some((c) => c.role === 'alert')).toBe(false);
  await press(t.settings.close);
  expect(
    drinkPhotos(draft.values.drinkMenu, [{ id: 'saved', name: 'Green Tea', photoUrl: null }]),
  ).toEqual(new Map([['saved', photo]]));
  expect(pick).toHaveBeenCalledTimes(2);
});
