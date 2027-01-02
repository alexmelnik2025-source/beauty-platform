import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { StyleSheet, type TextInputProps } from 'react-native';
import type { BusinessApi, Location } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { SalonScreen } from '../src/screens/SalonScreen';
import { locationCache } from '../src/screens/MessagesScreen';
import { warsaw } from './salonCountries';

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
  email: 'studio@example.com',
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

type Control = TextInputProps & { children?: ReactNode; onPress?: () => void };
const mounted = new Set<Control>();
function useMounted(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return null;
}
function MockControl(props: Control) {
  useMounted(props);
  return null;
}
function MockView(props: Control) {
  useMounted(props);
  return props.children;
}
jest.mock('expo-image-picker', () => ({}));
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
  Modal: MockView,
  KeyboardAvoidingView: MockView,
  Switch: MockControl,
  FlatList: ({
    data,
    renderItem,
  }: {
    data: unknown[];
    renderItem: (row: { item: unknown }) => ReactNode;
  }) => data.map((item) => renderItem({ item })),
  View: MockView,
  ScrollView: MockView,
  Pressable: MockView,
  Text: MockControl,
  TextInput: MockControl,
  ActivityIndicator: () => null,
}));
jest.mock('../src/screens/ProfilePhotos', () => ({
  ...jest.requireActual<object>('../src/screens/ProfilePhotos'),
  Thumbnail: MockControl,
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaProvider: MockView,
  SafeAreaView: MockView,
}));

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

function control(label: string) {
  const matches = [...mounted].filter((p) => p.accessibilityLabel === label);
  expect(matches).toHaveLength(1);
  return matches[0]!;
}
function press(label: string) {
  return act(async () => {
    await control(label).onPress!();
  });
}
function edit(label: string, value: string) {
  act(() => control(label).onChangeText!(value));
}
function alerts() {
  return [...mounted].filter((p) => p.role === 'alert').map((p) => p.children);
}
const salon = {
  role: 'owner' as const,
  orgId: 'org',
  orgName: 'Studio',
  locationId: location.id,
  locationName: location.name,
  city: location.city,
  currency: location.currency,
};
const t = DICTIONARIES.en;
const s = t.salon;
afterEach(() => locationCache.clear(salon));

async function openDetails() {
  const api = {
    location: async () => location,
    locations: jest.fn(async () => [location]),
    locationCountries: async () => [warsaw],
    salonProfileSteps: async () => null,
    updateLocation: jest.fn<BusinessApi['updateLocation']>(),
  };
  const onRenamed = jest.fn();
  await act(async () =>
    root.render(
      createElement(SalonScreen, {
        api: api as unknown as BusinessApi,
        locale: 'en',
        t,
        salon,
        onRenamed,
        onBack: jest.fn(),
      }),
    ),
  );
  await press(t.navigation.salonDetails);
  return { api, onRenamed };
}

function hasControl(label: string) {
  return [...mounted].some((p) => p.accessibilityLabel === label);
}

it('validates cleared required fields in order and lets the owner clear an optional email', async () => {
  const { api } = await openDetails();
  edit(s.name, '');
  edit(s.address, '   ');
  edit(s.city, '');
  edit(t.clientCard.email, '');
  for (const [label, message, original] of [
    [s.name, s.badName, location.name],
    [s.address, s.badAddress, location.addressLine],
    [s.city, s.badCity, location.city],
  ] as const) {
    await press(s.save);
    expect(api.updateLocation).not.toHaveBeenCalled();
    expect(alerts()).toEqual(['! ' + message]);
    expect(control(label)).toMatchObject({ 'aria-invalid': true, accessibilityHint: message });
    edit(label, original);
    expect(alerts()).toEqual([]);
  }
  api.updateLocation.mockResolvedValueOnce({ ...location, email: null, version: 4 });
  await press(s.save);
  expect(api.updateLocation.mock.calls).toEqual([['org', 'loc', 3, { email: null }]]);
  expect(hasControl(s.save)).toBe(false);
});

it('rejects an oversized address and retries the full 200-character address at 320px and 200% text', async () => {
  const { api } = await openDetails();
  const addressLine = 'Łódź, '.padEnd(190, 'A') + '\nLokal 123';
  expect(addressLine).toHaveLength(200);
  // A restored value can exceed the native input limit.
  edit(s.address, addressLine.repeat(10));
  await press(s.save);
  expect(alerts()).toEqual(['! ' + s.badAddress]);
  expect(api.updateLocation).not.toHaveBeenCalled();
  edit(s.address, addressLine);
  api.updateLocation
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce({ ...location, addressLine, version: 4 });
  await press(s.save);
  expect(alerts()).toEqual([t.error.network]);
  const input = control(s.address);
  expect(input).toMatchObject({
    value: addressLine,
    multiline: true,
    scrollEnabled: false,
    maxLength: 200,
  });
  expect(StyleSheet.flatten(input.style)).toMatchObject({ minWidth: 0, maxWidth: '100%' });
  expect(input.allowFontScaling).not.toBe(false);
  expect(input.maxFontSizeMultiplier || Infinity).toBeGreaterThanOrEqual(2);
  expect(control(s.save)).toMatchObject({ disabled: false });
  await press(s.save);
  expect(api.locations).toHaveBeenCalledTimes(1);
  const request = ['org', 'loc', 3, { addressLine }];
  expect(api.updateLocation.mock.calls).toEqual([request, request]);
  expect(alerts()).toEqual([]);
  expect(hasControl(s.save)).toBe(false);
  await press('‹ ' + t.navigation.settings);
  await press(t.navigation.salonDetails);
  expect(control(s.address).value).toBe(addressLine);
});

it('discards invalid details without saving and restores the original fields on return', async () => {
  const { api, onRenamed } = await openDetails();
  edit(s.name, 'New studio');
  edit(s.address, '');
  edit(t.clientCard.email, '');
  await press(s.save);
  expect(alerts()).toEqual(['! ' + s.badAddress]);
  await press('‹ ' + t.navigation.settings);
  await press(t.settings.dontSave);
  expect(hasControl(s.address)).toBe(false);
  const heading = [...mounted].find(
    (p) => p.role === 'heading' && p.children === t.navigation.settings,
  );
  expect(StyleSheet.flatten(heading?.style)).toMatchObject({ fontSize: 18 });
  await press(t.navigation.salonDetails);
  expect(control(s.name).value).toBe(location.name);
  expect(control(s.address).value).toBe(location.addressLine);
  expect(control(t.clientCard.email).value).toBe(location.email);
  expect(alerts()).toEqual([]);
  expect(hasControl(s.save)).toBe(false);
  expect(api.updateLocation).not.toHaveBeenCalled();
  expect(onRenamed).not.toHaveBeenCalled();
});
