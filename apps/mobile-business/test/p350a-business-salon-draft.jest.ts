import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { StyleSheet, type TextInputProps } from 'react-native';
import type { BusinessApi, Location } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { SalonDraft, settingsForm } from '../src/screens/SalonDraft';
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

function restart(draft: SalonDraft, latest = location) {
  return SalonDraft.restore(latest, JSON.parse(JSON.stringify(draft.storedEdits)));
}

it.each([null, {}, { originals: { name: 'Old' } }])(
  'opens %j without pending changes',
  (stored) => {
    const draft = SalonDraft.restore(location, stored);
    expect(draft.values).toEqual(settingsForm(location));
    expect(draft.dirty).toBe(false);
    expect(draft.hasConflict).toBe(false);
    expect(draft.storedEdits).toEqual({ originals: {} });
  },
);

it('keeps explicit clears across restarts but drops changes already applied on the server', () => {
  const initial = { ...location, email: 'a@example.com', askNote: true };
  const draft = SalonDraft.restore(initial, null);
  draft.change('email', '');
  draft.change('askNote', false);
  draft.change('languages', []);
  const latest = { ...initial, askNote: false, city: 'Łódź' };
  const reopened = restart(draft, latest);
  expect(reopened.values.city).toBe('Łódź');
  expect(reopened.hasConflict).toBe(false);
  expect(reopened.storedEdits).toEqual({
    email: '',
    languages: [],
    originals: { email: initial.email, languages: ['pl'] },
  });
  const changed = restart(reopened, { ...latest, email: 'b@example.com' });
  expect(changed.hasConflict).toBe(true);
  expect(changed.values.email).toBe('');
  expect(changed.storedEdits.originals?.email).toBe(initial.email);
});

it('restores booking activation only with a complete review of the current terms', () => {
  const current = { ...location, bookingTerms: 'Terms', privacyPolicy: 'Policy' };
  const draft = SalonDraft.restore(current, null);
  draft.change('onlineBookingEnabled', true);
  draft.change('city', 'Kraków');
  expect(restart(draft, current).edits).toEqual({ onlineBookingEnabled: true, city: 'Kraków' });
  const incomplete = JSON.parse(JSON.stringify(draft.storedEdits));
  delete incomplete.reviewedTerms.privacyPolicy;
  for (const restored of [
    SalonDraft.restore(current, incomplete),
    restart(draft, { ...current, bookingTerms: 'Updated' }),
    restart(draft, { ...current, privacyPolicy: 'Updated' }),
  ]) {
    expect(restored.values.onlineBookingEnabled).toBe(false);
    expect(restored.storedEdits).toEqual({ city: 'Kraków', originals: { city: location.city } });
  }
});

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
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
  Modal: MockView,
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
const pickPhotos = jest.fn<() => Promise<unknown>>();
jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: () => pickPhotos() }));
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
        openTeam: jest.fn(),
        openServices: jest.fn(),
        onBack: jest.fn(),
      }),
    ),
  );
  await press(t.navigation.salonDetails);
  return { api, onRenamed };
}

it('retries once with the latest input when the failed save left the version unchanged', async () => {
  const { api, onRenamed } = await openDetails();
  const address = 'Rynek 2';
  edit(s.address, address);
  api.updateLocation.mockRejectedValueOnce(new TypeError('offline'));
  await press(s.save);
  expect(alerts()).toEqual([t.error.network]);
  const input = control(s.address);
  expect(input.value).toBe(address);
  expect(StyleSheet.flatten(input.style)).toMatchObject({ minWidth: 0, maxWidth: '100%' });
  expect(input.allowFontScaling).not.toBe(false);
  expect(input.maxFontSizeMultiplier || Infinity).toBeGreaterThanOrEqual(2);
  const name = 'Studio Plus';
  edit(s.name, name);
  api.updateLocation.mockResolvedValueOnce({ ...location, name, addressLine: address, version: 4 });
  const retry = control(s.save).onPress!;
  await act(async () => {
    retry();
    retry();
  });
  expect(api.locations).toHaveBeenCalledTimes(1);
  expect(api.updateLocation.mock.calls).toEqual([
    ['org', 'loc', 3, { addressLine: address }],
    ['org', 'loc', 3, { addressLine: address, name }],
  ]);
  expect(onRenamed.mock.calls).toEqual([[name]]);
  expect(alerts()).toEqual([]);
  expect([...mounted].some((p) => p.accessibilityLabel === s.save)).toBe(false);
});

it('ignores a successful retry that arrives after leaving the editor', async () => {
  const { api, onRenamed } = await openDetails();
  const name = 'Other studio';
  edit(s.name, name);
  let finish!: (saved: Location) => void;
  api.updateLocation.mockRejectedValueOnce(new TypeError('offline')).mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await press(s.save);
  await press(s.save);
  expect(api.updateLocation).toHaveBeenCalledTimes(2);
  act(() => root.render(null));
  await act(async () => finish({ ...location, name, version: 4 }));
  expect(onRenamed).not.toHaveBeenCalled();
});
