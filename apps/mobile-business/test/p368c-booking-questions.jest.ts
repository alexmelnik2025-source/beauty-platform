import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, isValidElement, useLayoutEffect, type ReactNode } from 'react';
import { StyleSheet, type TextInputProps } from 'react-native';
import { type BusinessApi, type Location } from '../src/api';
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

type Control = TextInputProps & {
  'aria-invalid'?: boolean;
  children?: ReactNode;
  disabled?: boolean;
  onValueChange?: (value: boolean) => void;
  onPress?: () => void;
};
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
jest.mock('expo-image-picker', () => ({}));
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

async function openQuestions(saved = location, words = t) {
  const api = {
    location: async () => saved,
    locations: jest.fn(async () => [saved]),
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
        t: words,
        salon,
        onRenamed,
        openTeam: jest.fn(),
        openServices: jest.fn(),
        onBack: jest.fn(),
      }),
    ),
  );
  await press(s.questions);
  return api;
}

const q = t.settings.questions;
function toggle(label: string, value: boolean) {
  act(() => control(label).onValueChange!(value));
}
function visible(label: string) {
  return [...mounted].some((p) => p.accessibilityLabel === label);
}

it('restores a clean draft when the only newly enabled question is switched off', async () => {
  const api = await openQuestions();
  expect(visible(s.addDrink)).toBe(false);
  toggle(q.drinks, true);
  expect(visible(s.addDrink)).toBe(true);
  expect(visible(s.save)).toBe(true);
  toggle(q.drinks, false);
  for (const label of [q.mood, q.drinks, q.note]) expect(control(label).value).toBe(false);
  expect(visible(s.addDrink)).toBe(false);
  expect(visible(s.save)).toBe(false);
  expect(api.updateLocation).not.toHaveBeenCalled();
});

it('allows a long drinks question to shrink beside its switch at 320px and retains the menu after a failed save and retry', async () => {
  const drinks = q.drinks.repeat(100);
  const questions = { ...q, drinks };
  const drinkMenu = [{ id: 'tea', name: 'Tea', photoUrl: null }];
  const api = await openQuestions(
    { ...location, askDrink: true, drinkMenu },
    { ...t, settings: { ...t.settings, questions } },
  );
  const words = [...mounted].find(
    ({ children }) =>
      Array.isArray(children) &&
      children.some(
        (child) =>
          isValidElement<{ children: ReactNode }>(child) && child.props.children === drinks,
      ),
  );
  expect(StyleSheet.flatten(words?.style)).toMatchObject({ flex: 1, minWidth: 0 });
  expect(visible(q.drink + ': Tea')).toBe(true);
  toggle(drinks, false);
  api.updateLocation
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ ...location, drinkMenu, version: 4 });
  await press(s.save);
  expect(alerts()).toContain(t.error.network);
  expect(control(drinks).value).toBe(false);
  expect(visible(s.addDrink)).toBe(false);
  await press(s.save);
  const request = ['org', 'loc', 3, { askDrink: false }];
  expect(api.updateLocation.mock.calls).toEqual([request, request]);
  expect(alerts()).not.toContain(t.error.network);
  expect(visible(s.save)).toBe(false);
  toggle(drinks, true);
  expect(visible(q.drink + ': Tea')).toBe(true);
});
