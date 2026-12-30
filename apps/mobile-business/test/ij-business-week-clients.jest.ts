import { OfflineError } from '../src/network';
import { MyClientsScreen } from '../src/screens/MyClientsScreen';
import { ClientScreen } from '../src/screens/ClientScreen';
import { createDraftStore, FormDrafts } from '../src/formDrafts';
import type { CustomerDetail, CustomerList, GuardedClient } from '../src/api';
import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, type ReactNode } from 'react';
import { BusinessApi, type Calendar, type Location } from '../src/api';
import { CalendarNavigation } from '../src/calendarNavigation';
import { DICTIONARIES, fill } from '../src/i18n';
import { ClientsNowCard } from '../src/screens/ClientsNowCard';
import { ClientsScreen } from '../src/screens/ClientsScreen';
import type { SalonChoice } from '../src/screens/SalonsScreen';
import { WeekScreen } from '../src/screens/WeekScreen';

// Keep only mounted controls and text, including updates from memoized children.
type ElementProps = {
  testID?: string;
  children?: ReactNode;
  label?: string;
  accessibilityLabel?: string;
  accessibilityValue?: { text?: string };
  'aria-describedby'?: string;
  nativeID?: string;
  a11yLabel?: string;
  accessibilityRole?: string;
  accessibilityState?: { checked?: boolean };
  onPress?: () => void;
  onChangeText?: (text: string) => void;
};
const mockMounted = new Set<ElementProps>();
function mockElement(props: ElementProps) {
  const React = jest.requireActual<typeof import('react')>('react');
  React.useEffect(() => {
    mockMounted.add(props);
    return () => {
      mockMounted.delete(props);
    };
  }, [props]);
  return React.Children.toArray(props.children).filter(React.isValidElement);
}

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
  useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1, scale: 1 }),
  Pressable: mockElement,
  FlatList: ({
    ListHeaderComponent,
    data,
    renderItem,
  }: {
    ListHeaderComponent: ReactNode;
    data?: CustomerList;
    renderItem: (row: { item: CustomerList[number] }) => ReactNode;
  }) => {
    const React = jest.requireActual<typeof import('react')>('react');
    return React.createElement(
      React.Fragment,
      null,
      ListHeaderComponent,
      data?.map((item) =>
        React.createElement(React.Fragment, { key: item.id }, renderItem({ item })),
      ),
    );
  },
  View: ({ children }: ElementProps) => children,
  Modal: ({ children }: ElementProps) => children,
  ScrollView: ({ children }: ElementProps) => children,
  TextInput: mockElement,
  Text: mockElement,
}));
jest.mock('../src/ui', () => ({
  ...jest.requireActual<object>('../src/ui'),
  Button: mockElement,
  Pressable: mockElement,
  Heading: mockElement,
  ErrorText: mockElement,
}));

const t = DICTIONARIES.pl;
const date = '2026-12-23';
const timeZone = 'Europe/Warsaw';
const salon: SalonChoice = {
  orgId: 'org',
  orgName: 'Studio',
  locationId: 'loc',
  locationName: 'Salon',
  city: '',
  role: 'owner',
  currency: 'PLN',
};
let root: { render(node: ReactNode): void; unmount(): void };
let api: BusinessApi;
beforeEach(() => {
  Object.assign(globalThis, {
    window: {
      HTMLIFrameElement: class {},
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { createRoot } = jest.requireActual<{ createRoot(container: object): typeof root }>(
    'react-dom/client',
  );
  root = createRoot({
    nodeType: 11,
    addEventListener: jest.fn(),
    ownerDocument: { addEventListener: jest.fn() },
  });
  api = new BusinessApi('', { get: async () => null, set: async () => {} });
  jest.spyOn(Date, 'now').mockReturnValue(Date.parse(date + 'T09:00:00Z'));
});
afterEach(async () => {
  await act(async () => root.unmount());
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const render = (node: ReactNode) => act(async () => root.render(node));
const texts = () => [...mockMounted].map((item) => item.children);
function control(name: string, role?: string) {
  const found = [...mockMounted].find(
    (item) =>
      item.onPress &&
      (!role || item.accessibilityRole === role) &&
      [item.label, item.a11yLabel, item.accessibilityLabel, item.testID].includes(name),
  );
  if (!found?.onPress) throw new Error('Missing control: ' + name);
  return { ...found, press: found.onPress };
}
const press = (name: string, role?: string) => act(async () => control(name, role).press());

function week(onOpenDay = jest.fn<(day: string) => void>()) {
  return render(
    h(CalendarNavigation, {
      timeZone,
      children: h(WeekScreen, {
        api,
        t,
        salon,
        date,
        today: date,
        locale: 'pl',
        viewport: { current: null },
        renderGrid: () => null,
        onOpenDay,
        onBack: jest.fn(),
      }),
    }),
  );
}
const emptyWeek = {
  location: { timezone: timeZone, slotStepMinutes: 15 },
  staff: [],
  appointments: [],
  blocks: [],
  timeOff: [],
} as unknown as Calendar;

it('loads Monday through Sunday and opens the selected day with its visit count', async () => {
  const read = jest.spyOn(api, 'calendarRange').mockResolvedValue({
    ...emptyWeek,
    staff: [
      {
        id: 'a',
        displayName: 'Anna',
        days: [{ date, intervals: [{ start: '09:00', end: '11:00' }] }],
      },
    ],
    appointments: [
      {
        id: '1',
        date,
        start: date + 'T08:00:00Z',
        end: date + 'T09:00:00Z',
        time: '09:00',
        status: 'confirmed',
        staff: { id: 'a' },
        service: { name: 'Cut' },
      },
    ],
  } as unknown as Calendar);
  const open = jest.fn<(day: string) => void>();
  await week(open);
  expect(read).toHaveBeenCalledWith('org', 'loc', '2026-12-21', '2026-12-27');
  const label = control('load-day-' + date).accessibilityLabel;
  expect(label).toContain(fill(t.week.visits, { n: '1' }));
  expect(label).toContain('50%');
  await press('load-day-2026-12-24');
  expect(open).toHaveBeenCalledWith('2026-12-24');
});

it('retries a failed week and renders seven closed days for an empty calendar', async () => {
  const read = jest
    .spyOn(api, 'calendarRange')
    .mockRejectedValueOnce(new Error())
    .mockResolvedValue(emptyWeek);
  await week();
  expect(texts()).toContain(t.error.network);
  expect(texts()).not.toContain(t.loading);
  await press(t.retry);
  expect(read).toHaveBeenCalledTimes(2);
  expect(read.mock.calls[1]).toEqual(read.mock.calls[0]);
  expect(texts()).not.toContain(t.error.network);
  const days = [...mockMounted].filter((item) => item.testID?.startsWith('load-day-'));
  expect(days).toHaveLength(7);
  for (const day of days) expect(day.accessibilityLabel).toContain(t.week.closed);
});

function card(locationId: string, onlineBookingEnabled = true) {
  jest
    .spyOn(api, 'location')
    .mockResolvedValue({ onlineBookingEnabled, slug: 'studio' } as Location);
  return render(
    h(ClientsNowCard, { api, t, locale: 'pl', salon: { ...salon, locationId }, reloads: 1 }),
  );
}
const more = t.navigation.more + ': ' + t.clientsNow.label;
it('shows public opening hours in salon time and expands and collapses the details', async () => {
  const read = jest.spyOn(api, 'publicHours').mockResolvedValue({
    timezone: timeZone,
    openingHours: [],
    todayHours: { date, intervals: [{ start: '10:00', end: '18:00' }] },
  });
  await card('open');
  expect(api.location).toHaveBeenCalledWith('org', 'open');
  expect(read).toHaveBeenCalledWith('studio');
  expect(texts()).toContain(fill(t.clientsNow.openUntil, { time: '18:00' }));
  const detail = fill(t.clientsNow.today, { hours: '10:00–18:00' });
  expect(texts()).not.toContain(detail);
  await press(more);
  expect(texts()).toContain(detail);
  await press(more);
  expect(texts()).not.toContain(detail);
  expect(read).toHaveBeenCalledTimes(1);
});

it('skips public hours when online booking is disabled', async () => {
  const read = jest.spyOn(api, 'publicHours');
  await card('disabled', false);
  expect(read).not.toHaveBeenCalled();
  expect(texts()).toContain(t.salon.onlineOff);
});

it('recovers from a public hours failure and explains an empty schedule', async () => {
  const read = jest
    .spyOn(api, 'publicHours')
    .mockRejectedValueOnce(new Error())
    .mockResolvedValue({
      timezone: timeZone,
      openingHours: [],
      todayHours: { date, intervals: [] },
    });
  await card('closed');
  expect(texts()).toContain(t.error.network);
  await press(t.day.refresh);
  expect(read).toHaveBeenCalledTimes(2);
  expect(texts()).not.toContain(t.error.network);
  expect(texts()).toContain(t.clientsNow.closedNow);
  await press(more);
  expect(texts()).toContain(t.clientsNow.closedToday);
});

it('applies filters in ClientFiltersSheet and resets the selection and customer request', async () => {
  const c = t.clients;
  const read = jest.spyOn(api, 'customers').mockResolvedValue([]);
  jest.spyOn(api, 'customerTags').mockResolvedValue({ tags: [] });
  jest.spyOn(api, 'customerSegments').mockResolvedValue({
    birthdays: 0,
    consented: 0,
    newcomers: 0,
    overdue: 0,
    noShows: 0,
    once: 0,
  });
  await render(h(ClientsScreen, { api, t, salon, locale: 'pl', timeZone, onBack: jest.fn() }));
  const defaults = read.mock.calls[0]!.slice(0, -1);
  await press(c.filters + ' (0)');
  const inactive = fill(c.inactiveDays, { days: '30' });
  await press(inactive, 'radio');
  await press(c.sortRecent, 'radio');
  await press(c.consented + ' · 0', 'switch');
  expect(control(inactive, 'radio').accessibilityState?.checked).toBe(true);
  expect(control(c.consented + ' · 0', 'switch').accessibilityState?.checked).toBe(true);
  expect(read.mock.calls.at(-1)?.slice(0, -1)).toEqual([
    'org',
    '',
    50,
    30,
    '',
    0,
    true,
    0,
    false,
    false,
    false,
    0,
    'recent',
  ]);
  await press(c.clearFilters);
  expect(control(c.inactiveAll, 'radio').accessibilityState?.checked).toBe(true);
  expect(control(c.sortName, 'radio').accessibilityState?.checked).toBe(true);
  expect(control(c.consented + ' · 0', 'switch').accessibilityState?.checked).toBe(false);
  expect(read.mock.calls.at(-1)?.slice(0, -1)).toEqual(defaults);
  await press(t.clientCard.cancel);
  expect(texts()).not.toContain(c.filters);
  expect(control(c.filters + ' (0)')).toBeDefined();
});

it('discards local notes when a staff member reopens a client erased by the owner', async () => {
  Object.assign(window, { addEventListener: jest.fn(), removeEventListener: jest.fn() });
  const store = createDraftStore();
  store.set('client.a.editing', false, true);
  store.set('client.a.note', '', 'Private note');
  store.set('client.b.note', '', 'Other client');
  jest.spyOn(api, 'customer').mockResolvedValue({
    id: 'a',
    name: 'Anonymous',
    anonymizedAt: '2026-12-22T09:00:00Z',
    phone: null,
    email: null,
    note: null,
    tags: [],
    marketingConsent: null,
    visits: [],
    summary: { lastVisitAt: null },
    products: { purchases: [], totals: [] },
  } as unknown as CustomerDetail);
  jest.spyOn(api, 'permissions').mockRejectedValue(new Error());
  await render(
    h(FormDrafts, {
      store,
      children: h(ClientScreen, {
        api,
        t,
        salon: { ...salon, role: 'staff' },
        id: 'a',
        locale: 'pl',
        timeZone,
        onBack: jest.fn(),
      }),
    }),
  );
  expect(texts()).toContain(t.clients.contactsHidden);
  expect([...mockMounted].map((item) => item.label)).not.toContain(t.clients.save);
  expect(store.get('client.a.note')).toBeUndefined();
  expect(store.get('client.b.note')?.value).toBe('Other client');
});

it('distinguishes namesake client buttons by their visible contacts', async () => {
  const client = {
    name: 'Anna Nowak',
    phone: null,
    email: null,
    tags: null,
    note: null,
    birthday: null,
    anonymizedAt: null,
    locale: 'pl',
    version: 1,
    createdAt: '',
  } as const;
  jest.spyOn(api, 'customers').mockResolvedValue([
    { ...client, id: 'a', phone: '+48600111222' },
    { ...client, id: 'b', email: 'anna@example.org' },
  ]);
  jest.spyOn(api, 'customerTags').mockResolvedValue({ tags: [] });
  jest.spyOn(api, 'customerSegments').mockRejectedValue(new Error());
  await render(h(ClientsScreen, { api, t, salon, locale: 'pl', timeZone, onBack: jest.fn() }));
  const rows = [...mockMounted].filter(
    (item) =>
      item.accessibilityRole === 'button' &&
      item.accessibilityLabel === `${t.clients.card}: ${client.name}`,
  );
  expect(rows).toHaveLength(2);
  expectDetails(rows[0]!, '+48600111222');
  expectDetails(rows[1]!, 'anna@example.org');
});

function expectDetails(button: ElementProps, text: string) {
  expect(button.accessibilityValue?.text).toBe(text);
  const id = button['aria-describedby'];
  expect(id).toBeTruthy();
  expect([...mockMounted].find((item) => item.nativeID === id)?.children).toBe(text);
}

it('announces the current booking rule on the collapsed client card control', async () => {
  Object.assign(window, { addEventListener: jest.fn(), removeEventListener: jest.fn() });
  jest.spyOn(api, 'customer').mockResolvedValue({
    id: 'a',
    name: 'Anna',
    phone: null,
    email: null,
    note: null,
    tags: null,
    marketingConsent: null,
    visits: [],
    summary: { lastVisitAt: null },
    products: { purchases: [], totals: [] },
  } as unknown as CustomerDetail);
  jest.spyOn(api, 'guardClient').mockResolvedValue({
    rule: 'trusted',
    flagged: false,
    history: [],
  } as unknown as GuardedClient);
  jest.spyOn(api, 'customerTags').mockResolvedValue({ tags: [] });
  jest.spyOn(api, 'permissions').mockRejectedValue(new Error());
  jest.spyOn(api, 'loyaltyAccount').mockRejectedValue(new Error());
  await render(
    h(ClientScreen, { api, t, salon, id: 'a', locale: 'pl', timeZone, onBack: jest.fn() }),
  );
  await press(t.navigation.more);
  const guard = t.clients.guard;
  expectDetails(control(guard.rulesTitle, 'button'), guard.rules.trusted);
});

it('offers a labelled retry after losing the connection while loading public hours', async () => {
  const read = jest
    .spyOn(api, 'publicHours')
    .mockRejectedValueOnce(new OfflineError())
    .mockResolvedValue({
      timezone: timeZone,
      openingHours: [],
      todayHours: { date, intervals: [] },
    });
  await card('offline');
  expect(texts()).toContain(t.error.network);
  await press(`${t.day.refresh}: ${t.clientsNow.label}`);
  expect(read).toHaveBeenCalledTimes(2);
  expect(texts()).toContain(t.clientsNow.closedNow);
});

const client = { id: '1', name: 'Anna', visits: 2, lastVisitAt: date + 'T08:00:00Z' };
async function myClients() {
  await render(h(MyClientsScreen, { api, t, salon, locale: 'pl', timeZone, onBack: jest.fn() }));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
}

it('does not offer a stale page retry during a new search', async () => {
  const read = jest
    .spyOn(api, 'myClients')
    .mockResolvedValueOnce({ items: [client], total: 2 })
    .mockRejectedValueOnce(new OfflineError())
    .mockResolvedValue({ items: [], total: 0 });
  await myClients();
  await press(t.mySpace.more);
  expect(control(t.retry)).toBeDefined();
  const field = [...mockMounted].find((item) => item.accessibilityLabel === t.mySpace.clientName);
  await act(async () => field!.onChangeText!('Ewa'));
  expect(texts()).not.toContain(client.name);
  expect(texts()).not.toContain(t.error.network);
  expect([...mockMounted].some((item) => item.label === t.retry)).toBe(false);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 330));
  });
  expect(read.mock.calls.at(-1)?.[2]).toMatchObject({ search: 'Ewa', offset: 0 });
  expect(texts()).toContain(t.mySpace.nobody);
});

it('only retries a failed client read once on double press', async () => {
  const read = jest
    .spyOn(api, 'myClients')
    .mockRejectedValueOnce(new OfflineError())
    .mockResolvedValue({ items: [], total: 0 });
  await myClients();
  const retry = control(t.retry);
  await act(async () => {
    retry.press();
    retry.press();
  });
  expect(read).toHaveBeenCalledTimes(2);
  expect(texts()).toContain(t.mySpace.noClients);
});

it('advances past repeated clients when visits reorder pages', async () => {
  const read = jest
    .spyOn(api, 'myClients')
    .mockResolvedValueOnce({ items: [client], total: 2 })
    .mockResolvedValueOnce({ items: [client], total: 3 })
    .mockResolvedValue({ items: [{ ...client, id: '2', name: 'Ewa' }], total: 3 });
  await myClients();
  await press(t.mySpace.more);
  await press(t.mySpace.more);
  expect(read.mock.calls.map((call) => call[2].offset)).toEqual([0, 1, 2]);
  expect(texts().filter((text) => text === client.name)).toHaveLength(1);
  expect([...mockMounted].some((item) => item.label === t.mySpace.more)).toBe(false);
});
