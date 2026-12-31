import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, Children, createElement, useLayoutEffect, type ReactNode } from 'react';
import { BusinessApi, type Location, type SalonReport } from '../src/api';
import { businessMenuAccess } from '../src/businessMenu';
import { DICTIONARIES } from '../src/i18n';
import { BusinessMenu, type MenuDestination } from '../src/screens/BusinessMenu';
import { ReportsScreen } from '../src/screens/ReportsScreen';
import { SalonScreen } from '../src/screens/SalonScreen';
import { TeamScreen } from '../src/screens/TeamScreen';
import { dayNetWords } from '../src/screens/dayNetWords';

type Control = {
  children?: ReactNode;
  label?: string;
  testID?: string;
  accessibilityLabel?: string;
  onPress?: () => void;
};
const mounted = new Set<Control>();
function useControl(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
}
function MockText(props: Control) {
  useControl(props);
  return null;
}
function MockView(props: Control) {
  useControl(props);
  return props.children;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
  Modal: MockView,
  FlatList: ({ ListHeaderComponent }: { ListHeaderComponent: ReactNode }) => ListHeaderComponent,
  View: MockView,
  Text: MockText,
  ScrollView: MockView,
  Pressable: MockView,
  ActivityIndicator: () => null,
  TextInput: MockText,
}));
jest.mock('../src/ui', () => ({
  ...jest.requireActual<object>('../src/ui'),
  Button: MockText,
  Disclosure: MockView,
}));
jest.mock('expo-image-picker', () => ({}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: MockView,
  useSafeAreaInsets: () => ({ bottom: 0 }),
}));
jest.mock('../src/screens/LanguagePicker', () => ({ LanguagePicker: () => null }));
jest.mock('../src/screens/BookingLinkScreen', () => ({
  MenuBookingLink: ({ onOpen }: { onOpen: () => void }) =>
    createElement(MockText, { onPress: onOpen }),
}));
jest.mock('../src/screens/ClientScreen', () => ({}));
jest.mock('../src/screens/ClientsScreen', () => ({}));
const { createRoot } = jest.requireActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, {
    window: {
      HTMLIFrameElement: class {},
      innerWidth: 320,
      innerHeight: 640,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  root = createRoot({
    nodeType: 11,
    addEventListener: jest.fn(),
    ownerDocument: { addEventListener: jest.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const location: Location = {
  id: 'loc',
  organizationId: 'org',
  name: 'Studio',
  slug: 'studio',
  country: 'PL',
  currency: 'PLN',
  timezone: 'Europe/Warsaw',
  defaultLocale: 'pl',
  addressLine: 'Rynek 1',
  city: 'Warszawa',
  postalCode: '00-001',
  latitude: null,
  longitude: null,
  phone: null,
  email: null,
  description: null,
  languages: ['pl'],
  onlineBookingEnabled: false,
  minLeadMinutes: 60,
  bookingHorizonDays: 30,
  clientCancelDeadlineMinutes: 120,
  slotStepMinutes: 15,
  reminderHoursBefore: 24,
  waitlistHoldMinutes: 10,
  rebookReminderDays: 0,
  rebookReminderText: null,
  shopFulfillment: [],
  shopReservationDays: 3,
  askDrink: false,
  drinks: [],
  askMood: false,
  askNote: false,
  bookingTerms: null,
  privacyPolicy: null,
  version: 3,
  createdAt: '2026-01-01',
  updatedAt: '2026-01-01',
};
const t = DICTIONARIES.en;
type Role = Parameters<typeof businessMenuAccess>[0];
const today = '2026-12-31';
function props(api: BusinessApi, role: Role) {
  return {
    api,
    t,
    locale: 'en' as const,
    timeZone: location.timezone,
    onBack: jest.fn(),
    salon: {
      role,
      orgId: 'org',
      orgName: 'Studio',
      locationId: 'loc',
      locationName: location.name,
      city: location.city,
      currency: 'PLN',
    },
  };
}
function client() {
  return new BusinessApi('', { get: async () => null, set: async () => {} });
}
const show = (node: ReactNode) => act(async () => root.render(node));
const labels = () => [...mounted].map((p) => p.label ?? p.accessibilityLabel);
const hasId = (id: string) => [...mounted].some((p) => p.testID === id);

it('replaces all menu destinations when roles and individual grants change in place', async () => {
  const api = client();
  const common = ['bell', 'profile', 'reviews', 'vouchers'];
  const personal = [...common, 'schedule', 'myClients', 'myWaitlist', 'myLink', 'shop'];
  const management = [
    ...common,
    'team',
    'services',
    'guard',
    'link',
    'settings',
    'messages',
    'waitlist',
    'happy',
    'loyalty',
    'reports',
    'orders',
  ];
  async function check(
    role: Role,
    grants: Parameters<typeof businessMenuAccess>[1],
    expected: string[],
  ) {
    const opened: MenuDestination[] = [];
    await show(
      createElement(BusinessMenu, {
        ...props(api, role),
        access: businessMenuAccess(role, grants),
        salonName: 'Studio',
        hasProfile: true,
        canChangeSalon: false,
        unread: 0,
        onLocale: jest.fn(),
        onSignOut: jest.fn(),
        open: (id) => opened.push(id),
      }),
    );
    expect(
      [...mounted].some((p) => Children.toArray(p.children).includes(t.salons.role[role])),
    ).toBe(true);
    for (const control of mounted) control.onPress?.();
    expect(opened.sort()).toEqual([...expected].sort());
  }
  await check('owner', null, [...management, 'history']);
  await check('manager', null, management);
  await check('staff', null, personal);
  await check('staff', { viewOwnEarnings: true }, [...personal, 'reports', 'analysis']);
  await check('staff', { viewReports: true }, [...personal, 'reports']);
  await check('staff', { manageSettings: true }, [
    ...personal,
    'settings',
    'link',
    'guard',
    'happy',
    'loyalty',
  ]);
  await check('staff', { manageTeam: true }, [...personal, 'team']);
  await check('staff', {}, personal);
  await check('owner', {}, [...management, 'history']);
});

it('limits settlement settings to management and VAT to the owner', async () => {
  const api = client();
  jest.spyOn(api, 'location').mockResolvedValue(location);
  Object.assign(api, { salonProfileSteps: async () => null });
  for (const role of ['owner', 'manager', 'staff', 'owner'] as const) {
    await show(createElement(SalonScreen, { ...props(api, role), onRenamed: jest.fn() }));
    expect(labels()).toContain(t.navigation.salonDetails);
    expect(labels().includes(t.accounting.mode)).toBe(role !== 'staff');
    expect(labels().includes(dayNetWords.en.settings)).toBe(role === 'owner');
  }
});

it('keeps hours available with delegated team access but drops invitations, access and rate reads', async () => {
  const api = client();
  jest.spyOn(api, 'staff').mockResolvedValue([]);
  const members = jest.spyOn(api, 'members').mockResolvedValue([]);
  const invitations = jest.spyOn(api, 'invitations').mockResolvedValue([]);
  const rates = jest.fn(async () => ({ staff: [] }));
  Object.assign(api, { authed: rates });
  for (const role of ['owner', 'staff', 'manager', 'staff'] as const) {
    jest.clearAllMocks();
    await show(createElement(TeamScreen, { ...props(api, role), onOpenHours: jest.fn() }));
    expect(labels()).toContain(t.schedule.teamOpen);
    expect(labels().includes(t.team.newPerson)).toBe(role !== 'staff');
    expect(labels().includes(t.rights.open)).toBe(role !== 'staff');
    for (const read of [members, invitations, rates])
      expect(read).toHaveBeenCalledTimes(role === 'staff' ? 0 : 1);
  }
});
const empty = {
  from: today,
  to: today,
  scope: 'location',
  location: { currency: 'PLN' },
  totals: { visits: 0, paid: 0, revenueGrosze: 0 },
  staff: [],
  products: { totalGrosze: 0 },
  deliveries: { quantity: 0 },
  stocktakes: { missingQuantity: 0, extraQuantity: 0 },
  weekdays: [],
  busyHours: [],
  days: [],
  unbookedServices: [],
  discounts: { totalGrosze: 0 },
  occupancy: { staff: [] },
};
it('removes salon revenue while checking staff rights and only shows the authorized report', async () => {
  const api = client();
  let scope = 'location';
  jest.spyOn(api, 'report').mockImplementation(
    async (_org, _loc, from, to) =>
      ({
        ...empty,
        from,
        to,
        scope,
        totals: { visits: 1, paid: 1, revenueGrosze: scope === 'own' ? 1200 : 987600 },
      }) as unknown as SalonReport,
  );
  let resolve!: (allowed: boolean) => void;
  const permissions = jest.fn(
    () =>
      new Promise((done) => {
        resolve = (allowed) =>
          done({ me: { role: 'staff', permissions: { viewReports: allowed } } });
      }),
  );
  Object.assign(api, { permissions });
  const render = (role: Role) => show(createElement(ReportsScreen, { ...props(api, role), today }));
  const text = () =>
    [...mounted]
      .map((p) => (typeof p.children === 'string' ? p.children : ''))
      .join(' ')
      .replace(/[^0-9]/g, '');
  await render('owner');
  expect(hasId('report-open-stock')).toBe(true);
  expect(text()).toContain('9876');
  await render('staff');
  expect(permissions).toHaveBeenCalledTimes(1);
  expect(hasId('report-summary')).toBe(false);
  expect(text()).not.toContain('9876');
  await act(async () => resolve(false));
  expect([...mounted].some((p) => p.children === t.error.generic)).toBe(true);
  expect(hasId('report-summary')).toBe(false);
  await render('manager');
  expect(hasId('report-open-stock')).toBe(true);
  await render('staff');
  await act(async () => resolve(true));
  expect(hasId('report-open-stock')).toBe(true);
  expect(text()).toContain('9876');
  await render('manager');
  scope = 'own';
  await render('staff');
  expect(hasId('report-summary')).toBe(true);
  expect(hasId('report-open-stock')).toBe(false);
  expect([...mounted].some((p) => p.children === t.reports.ownHint)).toBe(true);
  expect(text()).not.toContain('9876');
  expect(permissions).toHaveBeenCalledTimes(2);
});

it('only the owner can select a manager in an open invitation', async () => {
  const api = client();
  for (const method of ['members', 'invitations', 'staff'] as const)
    jest.spyOn(api, method).mockResolvedValue([]);
  Object.assign(api, { authed: async () => ({ staff: [] }) });
  const render = (role: Role) =>
    show(createElement(TeamScreen, { ...props(api, role), onOpenHours: jest.fn() }));
  await render('owner');
  await act(async () => {
    [...mounted].find((p) => p.label === t.team.newPerson)!.onPress!();
  });
  expect(labels()).toContain(t.team.roles.manager);
  await render('manager');
  expect(labels()).not.toContain(t.team.roles.manager);
  expect(labels()).toContain(t.team.send);
  await render('staff');
  expect(labels()).not.toContain(t.team.send);
});
