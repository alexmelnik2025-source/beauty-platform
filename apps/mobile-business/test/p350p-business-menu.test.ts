import { lookWords } from '../src/locales/lookWords';
import React, { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { effectivePermissions } from '../../api/src/organizations/permissions';
import { BusinessApi } from '../src/api';
import { businessMenuAccess } from '../src/businessMenu';
import { pl as t } from '../src/locales/pl';
import { BusinessMenu, type MenuDestination } from '../src/screens/BusinessMenu';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  View: ({ children }: { children: ReactNode }) => children,
  ScrollView: ({ children }: { children: ReactNode }) => children,
  Text: () => null,
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
}));
const button = vi.fn(
  (_props: { accessibilityLabel: string; accessibilityRole: string; onPress(): void }) => null,
);
vi.mock('../src/ui', () => ({
  colors: {},
  Card: ({ children }: { children: ReactNode }) => children,
  Pressable: (props: Parameters<typeof button>[0]) => button(props),
  Button: () => null,
}));
vi.mock('../src/screens/LanguagePicker', () => ({ LanguagePicker: () => null }));
vi.mock('../src/screens/BookingLinkScreen', () => ({
  MenuBookingLink: ({ onOpen }: { onOpen(): void }) =>
    button({ accessibilityRole: 'button', accessibilityLabel: 'booking link', onPress: onOpen }),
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
});

const labels: Record<MenuDestination, string> = {
  bell: t.notifications.open,
  link: 'booking link',
  team: t.businessMenu.teamAndHours,
  schedule: t.schedule.open,
  analysis: t.analysis.open,
  services: t.services.open,
  myClients: t.mySpace.myClients,
  myWaitlist: t.mySpace.myWaitlist,
  myLink: t.mySpace.myLink,
  shop: t.shop.open,
  guard: t.guard.open,
  happy: t.happyHours.open,
  vouchers: t.vouchers.open,
  loyalty: t.loyalty.open,
  waitlist: t.waitlist.title,
  reviews: t.reviews.open,
  reports: t.reports.open,
  history: t.history.open,
  messages: t.messages.open,
  settings: t.navigation.settings,
  look: lookWords.pl.look,
  brand: lookWords.pl.brand,
  orders: t.businessMenu.orders.title,
  profile: t.profile.open,
  changeSalon: t.changeSalon,
};
type Role = Parameters<typeof businessMenuAccess>[0];
type Grants = Parameters<typeof businessMenuAccess>[1];
const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });

function checkMenu(role: Role, grants: Grants, rows: MenuDestination[]) {
  const open = vi.fn();
  button.mockClear();
  act(() =>
    root.render(
      createElement(BusinessMenu, {
        api,
        t,
        locale: 'pl',
        salon: {
          orgId: 'org',
          locationId: 'loc',
          role,
          currency: 'PLN',
          city: 'Łódź',
          orgName: 'Studio',
          locationName: 'Studio',
        },
        salonName: 'Studio',
        access: businessMenuAccess(role, grants),
        hasProfile: true,
        canChangeSalon: true,
        unread: 0,
        onLocale: vi.fn(),
        open,
        onSignOut: vi.fn(),
      }),
    ),
  );
  const expected: MenuDestination[] = [
    'bell',
    ...rows,
    'profile',
    ...(role === 'staff' ? (['look'] as const) : []),
    'changeSalon',
  ];
  expect(button.mock.calls.map(([p]) => p.accessibilityLabel)).toEqual(
    expected.map((id) => labels[id]),
  );
  for (const [props] of button.mock.calls) {
    expect(props.accessibilityRole).toBe('button');
    props.onPress();
  }
  expect(open.mock.calls).toEqual(expected.map((id) => [id]));
}

it.each(['owner', 'manager'] as const)(
  'routes each labelled %s action even with an empty permissions response',
  (role) => {
    checkMenu(role, null, [
      'link',
      'team',
      'services',
      'guard',
      ...(role === 'owner' ? (['history', 'brand'] as const) : []),
      'look',
      'settings',
      'messages',
      'waitlist',
      'reviews',
      'happy',
      'vouchers',
      'loyalty',
      'reports',
      'orders',
    ]);
  },
);

it('leaves only common shortcuts for an unknown role without grants', () => {
  checkMenu('unknown' as Role, {}, ['look']);
});

const personal: MenuDestination[] = ['myClients', 'myWaitlist', 'myLink', 'reviews', 'vouchers'];
it('replaces sales with orders and removes settings again as staff rights arrive and are revoked on the same screen', () => {
  checkMenu('staff', null, ['schedule', ...personal, 'shop']);
  checkMenu(
    'staff',
    effectivePermissions('staff', 'specialist_pro', null, {
      manageSettings: true,
      manageShop: true,
      viewOwnEarnings: true,
    }),
    [
      'link',
      'schedule',
      'analysis',
      'reports',
      ...personal,
      'guard',
      'settings',
      'happy',
      'loyalty',
      'orders',
    ],
  );
  checkMenu('staff', effectivePermissions('staff', 'specialist', null, {}), [
    'schedule',
    ...personal,
    'shop',
  ]);
});

it('drops the schedule when reception rights arrive without losing personal destinations', () => {
  checkMenu('staff', {}, ['schedule', ...personal, 'shop']);
  checkMenu('staff', effectivePermissions('staff', 'reception', null, {}), [...personal, 'shop']);
});
