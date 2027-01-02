import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { type TextInputProps } from 'react-native';
import type { BusinessApi, Location } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { SalonDraft, type StoredSalonEdits } from '../src/screens/SalonDraft';
import { salonChoiceDetails, salonChoiceName } from '../src/screens/salonChoiceDetails';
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

it('leaves the draft empty when only stale originals and incomplete edits remain', () => {
  const draft = SalonDraft.restore(location, {
    slotStepMinutes: '30',
    drinkMenu: [{ key: 'local', name: 'Tea', photoUrl: null, photo: {} }],
    originals: { slotStepMinutes: 10, name: 'Previous' },
  } as unknown as StoredSalonEdits);
  expect(draft.values.slotStepMinutes).toBe(15);
  expect(draft.values.drinkMenu).toEqual([]);
  expect(draft.dirty).toBe(false);
  expect(draft.storedEdits).toEqual({ originals: {} });
});

it('keeps unsaved contact details when discarding a conflicting edit with an incomplete baseline', () => {
  const draft = SalonDraft.restore(location, {
    name: 'Next',
    email: 'new@example.com',
    originals: { name: 'Previous' },
  });
  expect(draft.hasConflict).toBe(true);
  draft.revert(['name']);
  expect(draft.values.name).toBe(location.name);
  expect(draft.hasConflict).toBe(false);
  expect(draft.storedEdits).toEqual({ email: 'new@example.com', originals: { email: '' } });
});

it('omits missing role and city when the company doubles as the branch name', () => {
  const choice = { locationName: '  ', orgName: ' Studio ', city: '  ' };
  expect(salonChoiceName(choice)).toBe('Studio');
  expect(salonChoiceDetails(choice, undefined)).toBe('');
  expect(salonChoiceDetails({ ...choice, locationName: 'West' }, undefined)).toBe('Studio');
});

it('keeps only the city when both names are missing and the role is blank', () => {
  const choice = { locationName: '', orgName: ' ', city: ' Łódź ' };
  expect(salonChoiceName(choice)).toBe('');
  expect(salonChoiceDetails(choice, '  ')).toBe('Łódź');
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
const other = { ...location, id: 'west', name: 'West', version: 8 };
const west = { ...salon, locationId: other.id, locationName: other.name };
afterEach(() => {
  locationCache.clear(salon);
  locationCache.clear(west);
});

function editor() {
  const api = {
    location: jest.fn<BusinessApi['location']>().mockResolvedValue(location),
    locations: jest.fn<BusinessApi['locations']>(),
    locationCountries: async () => [warsaw],
    salonProfileSteps: async () => null,
    updateLocation: jest.fn<BusinessApi['updateLocation']>(),
  };
  const onRenamed = jest.fn();
  const render = (choice: typeof salon) =>
    act(async () => {
      root.render(
        createElement(SalonScreen, {
          api: api as unknown as BusinessApi,
          locale: 'en',
          t,
          salon: choice,
          onRenamed,
          onBack: jest.fn(),
        }),
      );
    });
  return { api, render, onRenamed };
}

it.each(['success', 'failure'])(
  'ignores a late %s from the first salon while editing the second',
  async (outcome) => {
    const { api, render } = editor();
    const first = Promise.withResolvers<Location>();
    api.location.mockReturnValueOnce(first.promise).mockResolvedValueOnce(other);
    await render(salon);
    await render(west);
    expect(api.location.mock.calls.map(([, id]) => id)).toEqual([location.id, other.id]);
    await press(t.navigation.salonDetails);
    expect(control(s.name).value).toBe(other.name);
    edit(s.address, 'West 2');
    await act(async () => {
      if (outcome === 'success') first.resolve(location);
      else first.reject(new TypeError('offline'));
    });
    expect(alerts()).toEqual([]);
    expect(control(s.address).value).toBe('West 2');
    api.updateLocation.mockResolvedValueOnce({ ...other, addressLine: 'West 2', version: 9 });
    await press(s.save);
    expect(api.updateLocation.mock.calls).toEqual([['org', 'west', 8, { addressLine: 'West 2' }]]);
  },
);

it('retries only the new edit after a lost save and a verification response for another salon', async () => {
  const { api, render, onRenamed } = editor();
  const saved = { ...location, name: 'East', version: 4 };
  await render(salon);
  await press(t.navigation.salonDetails);
  edit(s.name, saved.name);
  api.updateLocation.mockRejectedValueOnce(new TypeError('offline'));
  await press(s.save);
  expect(alerts()).toEqual([t.error.network]);
  edit(s.address, 'Rynek 2');
  api.locations.mockResolvedValue([saved]);
  api.location.mockResolvedValueOnce({ ...saved, id: other.id }).mockResolvedValueOnce(saved);
  await press(s.save);
  expect(alerts()).toEqual([t.error.network]);
  expect(control(s.name).value).toBe(saved.name);
  expect(control(s.address).value).toBe('Rynek 2');
  expect(onRenamed).not.toHaveBeenCalled();
  await press(s.save);
  expect(api.updateLocation).toHaveBeenCalledTimes(1);
  expect(onRenamed.mock.calls).toEqual([[saved.name]]);
  expect(control(s.address).value).toBe('Rynek 2');
  api.updateLocation.mockResolvedValueOnce({ ...saved, addressLine: 'Rynek 2', version: 5 });
  await press(s.save);
  expect(api.updateLocation.mock.calls).toEqual([
    ['org', 'loc', 3, { name: saved.name }],
    ['org', 'loc', 4, { addressLine: 'Rynek 2' }],
  ]);
  expect(alerts()).toEqual([]);
  expect([...mounted].some((p) => p.accessibilityLabel === s.save)).toBe(false);
});
