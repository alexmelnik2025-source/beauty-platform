import React, {
  act,
  Children,
  createElement,
  isValidElement,
  useLayoutEffect,
  type ReactNode,
} from 'react';
import { StyleSheet, Text, type TextProps, type ViewStyle } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BusinessApi } from '../src/api';
import { pl as t } from '../src/locales/pl';
import { DayScreen } from '../src/screens/DayScreen';
import type { MainTab } from '../src/BusinessTabPager';

type Control = {
  accessibilityLabel?: string;
  children?: ReactNode;
  onPress(): void;
  style?: ViewStyle | ((state: { pressed: boolean }) => ViewStyle);
};
const controls = new Set<Control>();
const handlers = new Set<() => boolean>();
function NativeButton(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return null;
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual('react-native-web')),
  useWindowDimensions: () => ({ width: 320, height: 640, fontScale: 2, scale: 1 }),
  AppState: { addEventListener: () => ({ remove: vi.fn() }) },
  BackHandler: {
    addEventListener: (_event: string, handler: () => boolean) => {
      handlers.add(handler);
      return { remove: () => handlers.delete(handler) };
    },
  },
  Pressable: (props: Control) => createElement(NativeButton, props),
  Text: () => null,
  TextInput: () => null,
  ActivityIndicator: () => null,
  View: ({ children }: { children: ReactNode }) => children,
  ScrollView: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('expo-camera', () => ({}));
vi.mock('expo-image-picker', () => ({}));
vi.mock('expo-secure-store', () => ({}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock('../src/calendarNavigation', () => ({ useCalendarJump: vi.fn() }));
vi.mock('../src/screens/BookingLinkScreen', () => ({ MenuBookingLink: () => null }));
vi.mock('../src/screens/LanguagePicker', () => ({ LanguagePicker: () => null }));
vi.mock('../src/FormScrollView', () => ({
  FormScrollView: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../src/screens/PickupSearch', () => ({ PickupSearch: () => null }));

// Only mount the selected More page. DayScreen owns the tab and detail transitions.
type Tabs = { selected: MainTab; onSelect(tab: MainTab): void };
let tabs: Tabs;
vi.mock('../src/TabBarLens', () => ({
  TabBarLens: (props: Tabs) => {
    tabs = props;
    return null;
  },
}));
vi.mock('../src/BusinessTabPager', () => ({
  BusinessTabPager: ({ selected, children }: Tabs & { children: { more: ReactNode } }) =>
    selected === 'more' ? children.more : null,
}));

type Root = { render(node: ReactNode): void; unmount(): void };
const { createRoot } = await vi.importActual<{ createRoot(container: object): Root }>(
  'react-dom/client',
);
let root: Root;
beforeEach(() => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  root = createRoot({
    nodeType: 11,
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  expect(handlers.size).toBe(0);
  expect(controls.size).toBe(0);
});

type Role = 'owner' | 'manager' | 'staff';
async function openMenu(role: Role) {
  const api = {
    me: async () => ({ user: { id: 'me', name: 'Anna' } }),
    staff: async () => [{ id: 'stylist', userId: 'me', displayName: 'Anna' }],
    permissions: async () => ({ me: { role, permissions: {} } }),
    calendar: vi.fn().mockRejectedValue(new Error()),
    report: vi.fn().mockRejectedValue(new Error()),
    timeBlocks: async () => [],
    unreadNotifications: async () => ({ unread: 0 }),
    myWaitlist: async () => ({ items: [] }),
    waitlist: vi.fn().mockResolvedValue({ items: [] }),
    shopOrders: vi.fn().mockResolvedValue({ orders: [], currency: 'PLN' }),
    shippingOrders: async () => ({ orders: [] }),
    orderReturns: async () => ({ orders: [] }),
    counterProducts: vi.fn().mockResolvedValue([]),
  };
  await act(async () =>
    root.render(
      createElement(DayScreen, {
        api: api as unknown as BusinessApi,
        t,
        locale: 'pl',
        timeZone: 'Europe/Warsaw',
        canChangeSalon: false,
        salon: {
          orgId: 'org',
          orgName: 'Org',
          locationId: role,
          locationName: 'Salon',
          role,
          currency: 'PLN',
          city: '',
        },
        onChangeSalon: vi.fn(),
        onSignOut: vi.fn(),
        onLocale: vi.fn(),
      }),
    ),
  );
  await act(async () => tabs.onSelect('more'));
  return api;
}

const matches = (label: string) =>
  [...controls].filter((button) => button.accessibilityLabel === label);
function action(label: string) {
  const buttons = matches(label);
  expect(buttons, label).toHaveLength(1);
  const button = buttons[0]!;
  // Check native constraints for 200% text. The test renderer cannot measure line breaks.
  const style = StyleSheet.flatten(
    typeof button.style === 'function' ? button.style({ pressed: false }) : button.style,
  );
  expect(style?.height).toBeUndefined();
  expect(style?.maxHeight).toBeUndefined();
  const text = Children.toArray(button.children).find(
    (child) => isValidElement<TextProps>(child) && child.type === Text,
  );
  if (!isValidElement<TextProps>(text)) throw new Error(label);
  expect(text.props.numberOfLines).toBeUndefined();
  expect(text.props.allowFontScaling).not.toBe(false);
  expect(text.props.maxFontSizeMultiplier ?? 2).toBeGreaterThanOrEqual(2);
  if (label !== t.shop.back) {
    expect(text.props.children).toBe(label);
    expect(StyleSheet.flatten(text.props.style)?.flexShrink).toBe(1);
  }
  return button.onPress;
}
async function hardwareBack() {
  expect(handlers.size).toBe(1);
  await act(async () => {
    expect([...handlers][0]!()).toBe(true);
  });
}
const orders = t.businessMenu.orders.title;
const waiting = t.waitlist.title;
function checkMenu(role: Role) {
  expect(tabs.selected).toBe('more');
  expect(matches(t.shop.back)).toHaveLength(0);
  expect(matches(t.history.open)).toHaveLength(role === 'owner' ? 1 : 0);
  for (const label of [orders, waiting, t.navigation.settings, t.messages.open])
    expect(matches(label), label).toHaveLength(role === 'staff' ? 0 : 1);
  for (const label of [t.shop.open, t.mySpace.myWaitlist, t.schedule.open])
    expect(matches(label), label).toHaveLength(role === 'staff' ? 1 : 0);
}

it.each(['owner', 'manager'] as const)(
  'returns to the %s menu between orders and the salon waitlist',
  async (role) => {
    const api = await openMenu(role);
    checkMenu(role);
    const first = action(waiting);
    const last = action(orders);
    await act(async () => {
      first();
      last();
    });
    expect(api.waitlist).not.toHaveBeenCalled();
    expect(api.shopOrders).toHaveBeenCalledTimes(1);
    expect(matches(waiting)).toHaveLength(0);
    action(t.shop.back);
    await hardwareBack();
    checkMenu(role);
    const press = action(waiting);
    await act(async () => {
      press();
      press();
    });
    expect(api.waitlist).toHaveBeenCalledTimes(1);
    expect(matches(orders)).toHaveLength(0);
    const back = action(t.shop.back);
    await act(async () => {
      back();
      back();
    });
    checkMenu(role);
    await hardwareBack();
    expect(tabs.selected).toBe('calendar');
    expect(handlers.size).toBe(0);
  },
);

it('opens one specialist shop and returns through More to the calendar', async () => {
  const api = await openMenu('staff');
  checkMenu('staff');
  const press = action(t.shop.open);
  await act(async () => {
    press();
    press();
  });
  expect(api.counterProducts).toHaveBeenCalledTimes(1);
  expect(api.shopOrders).not.toHaveBeenCalled();
  expect(matches(t.schedule.open)).toHaveLength(0);
  action(t.shop.back);
  await hardwareBack();
  checkMenu('staff');
  await hardwareBack();
  expect(tabs.selected).toBe('calendar');
  expect(handlers.size).toBe(0);
});
