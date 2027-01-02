import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, useState, type ReactNode } from 'react';
import type { BusinessApi, Location } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { NewSalonScreen, type PendingOrganization } from '../src/screens/NewSalonScreen';
import { SalonScreen } from '../src/screens/SalonScreen';
import { SalonsScreen, type SalonChoice } from '../src/screens/SalonsScreen';
import { warsaw } from './salonCountries';

type Control = {
  children?: ReactNode;
  accessibilityLabel?: string;
  disabled?: boolean;
  value?: string;
  onPress?: () => void;
  onChangeText?: (text: string) => void;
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
  View: MockView,
  Switch: MockText,
  Modal: MockView,
  ActivityIndicator: () => null,
  ScrollView: MockView,
  Pressable: MockView,
  Text: MockText,
  TextInput: MockText,
}));
jest.mock('expo-image-picker', () => ({}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: MockView,
  SafeAreaProvider: MockView,
}));
const { createRoot } = jest.requireActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, {
    document: { addEventListener: jest.fn(), removeEventListener: jest.fn() },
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
  Reflect.deleteProperty(globalThis, 'document');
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
  state: null,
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
const first: SalonChoice = {
  orgId: location.organizationId,
  orgName: 'Company',
  role: 'owner',
  locationId: location.id,
  locationName: location.name,
  city: location.city,
  currency: location.currency,
};

function button(label: string) {
  const matches = [...mounted].filter((p) => p.accessibilityLabel === label && p.onPress);
  expect(matches).toHaveLength(1);
  return matches[0]!;
}
function field(label: string) {
  const matches = [...mounted].filter((p) => p.accessibilityLabel === label && p.onChangeText);
  expect(matches).toHaveLength(1);
  return matches[0]!;
}
function press(label: string) {
  const action = button(label);
  expect(action.disabled).toBeFalsy();
  return act(async () => {
    action.onPress!();
  });
}

// Connect the three screens directly, skipping the calendar and menu.
async function open(choices: SalonChoice[], methods: object) {
  const api = {
    locationCountries: async () => [warsaw],
    salonProfileSteps: async () => null,
    ...methods,
  } as unknown as BusinessApi;
  const onCreated = jest.fn();
  const onChoose = jest.fn();
  function Flow() {
    const [salon, select] = useState<SalonChoice | null>(null);
    const [creating, create] = useState(false);
    const [organization, setOrganization] = useState<PendingOrganization | null>(null);
    if (creating)
      return createElement(NewSalonScreen, {
        api,
        t,
        locale: 'en',
        organization,
        onOrganizationCreated: setOrganization,
        onBack: () => create(false),
        onCreated,
      });
    if (salon)
      return createElement(SalonScreen, {
        api,
        t,
        locale: 'en',
        salon,
        onBack: () => select(null),
        onRenamed: jest.fn(),
      });
    return createElement(SalonsScreen, {
      t,
      choices,
      onChoose: (choice) => {
        onChoose(choice);
        select(choice);
      },
      onCreate: () => create(true),
      onSignOut: async () => {},
    });
  }
  await act(async () => root.render(createElement(Flow)));
  return { onCreated, onChoose };
}

it('opens the only salon once and shows its current details instead of the picker snapshot', async () => {
  const read = jest.fn(async () => ({ ...location, name: 'Renamed' }));
  const { onChoose } = await open([{ ...first }], { location: read });
  const tap = button(first.locationName).onPress!;
  await act(async () => {
    tap();
    tap();
  });
  expect(onChoose).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledWith(first.orgId, first.locationId);
  await press(t.navigation.salonDetails);
  expect(field(t.salon.name).value).toBe('Renamed');
});

it.each([first.orgId, 'another-org'])(
  'keeps the selected salon in %s visible after a late reply and reloads the previous one on return',
  async (orgId) => {
    // The settings cache uses the choice object as its key across visits.
    const previous = { ...first };
    const second = { ...first, orgId, locationId: 'other', locationName: 'North' };
    const pending = Promise.withResolvers<Location>();
    const read = jest
      .fn<BusinessApi['location']>()
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce({
        ...location,
        id: second.locationId,
        organizationId: orgId,
        name: 'North',
        addressLine: 'North 7',
      })
      .mockResolvedValueOnce({ ...location, addressLine: 'New 9' });
    const { onChoose } = await open([previous, second], { location: read });
    await press(first.locationName);
    expect(read).toHaveBeenCalledWith(first.orgId, first.locationId);
    await press(t.salon.back);
    const choose = button(second.locationName).onPress!;
    const stray = button(first.locationName).onPress!;
    await act(async () => {
      choose();
      stray();
    });
    expect(onChoose.mock.calls).toEqual([[previous], [second]]);
    expect(read.mock.calls).toEqual([
      [first.orgId, first.locationId],
      [second.orgId, second.locationId],
    ]);
    await press(t.navigation.salonDetails);
    expect(field(t.salon.address).value).toBe('North 7');
    await act(async () => pending.resolve(location));
    expect(field(t.salon.address).value).toBe('North 7');
    expect(field(t.salon.name).value).toBe('North');
    await press(`‹ ${t.navigation.settings}`);
    await press(t.salon.back);
    await press(first.locationName);
    expect(read).toHaveBeenNthCalledWith(3, first.orgId, first.locationId);
    await press(t.navigation.salonDetails);
    expect(field(t.salon.address).value).toBe('New 9');
  },
);

it('retries a failed first location from the empty picker without duplicating either write on double taps', async () => {
  const company = { id: first.orgId, name: first.orgName, role: 'owner' };
  const me = jest
    .fn(async () => ({ organizations: [company] }))
    .mockResolvedValueOnce({ organizations: [] });
  const createOrganization = jest.fn(async () => company);
  const locations = jest.fn(async () => []);
  const pending = Promise.withResolvers<Location>();
  const createLocation = jest
    .fn<BusinessApi['createLocation']>()
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce(location);
  const { onCreated } = await open([], { me, createOrganization, locations, createLocation });
  await press(t.salons.create);
  for (const [label, value] of [
    [t.newSalon.orgName, first.orgName],
    [t.newSalon.locationName, first.locationName],
    [t.salon.address, location.addressLine],
    [t.salon.city, location.city],
    [t.salon.postalCode, location.postalCode],
  ] as const) {
    act(() => field(label).onChangeText!(value));
  }
  async function submitTwice() {
    const submit = button(t.newSalon.create);
    expect(submit.disabled).toBeFalsy();
    await act(async () => {
      submit.onPress!();
      submit.onPress!();
    });
  }
  await submitTwice();
  expect(createLocation).toHaveBeenCalledTimes(1);
  expect(button(t.newSalon.create).disabled).toBe(true);
  await act(async () => pending.reject(new TypeError('offline')));
  expect(onCreated).not.toHaveBeenCalled();
  expect([...mounted].some((p) => p.children === t.error.network)).toBe(true);
  expect(field(t.salon.address).value).toBe(location.addressLine);
  await submitTwice();
  expect(createOrganization).toHaveBeenCalledTimes(1);
  expect(locations.mock.calls).toEqual([[company.id]]);
  expect(createLocation).toHaveBeenCalledTimes(2);
  expect(createLocation.mock.calls[1]).toEqual([
    company.id,
    expect.objectContaining({ name: first.locationName, addressLine: location.addressLine }),
  ]);
  expect(createLocation.mock.calls[1]).toEqual(createLocation.mock.calls[0]);
  expect(onCreated).toHaveBeenCalledTimes(1);
});
