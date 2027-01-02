import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import type { BusinessApi, Location, LocationCountry, SalonPhoto } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { SalonScreen } from '../src/screens/SalonScreen';
import { warsaw, prague } from './salonCountries';

type Control = { children?: ReactNode; accessibilityLabel?: string; onPress?: () => void };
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
  FlatList: ({
    data,
    renderItem,
  }: {
    data: unknown[];
    renderItem: (row: { item: unknown }) => ReactNode;
  }) => data.map((item) => renderItem({ item })),
  Switch: MockText,
  View: MockView,
  ScrollView: MockView,
  Pressable: MockView,
  Text: MockText,
  TextInput: MockText,
  ActivityIndicator: () => null,
}));
const pickPhotos = jest.fn<() => Promise<unknown>>();
jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: () => pickPhotos() }));
jest.mock('../src/screens/ProfilePhotos', () => ({
  ...jest.requireActual<object>('../src/screens/ProfilePhotos'),
  Thumbnail: MockText,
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
const s = t.salon;
function visible(text: string) {
  return [...mounted].some((p) => p.children === text);
}
async function open() {
  const api = {
    location: async () => location,
    salonProfileSteps: async () => null,
    locationCountries: jest.fn<BusinessApi['locationCountries']>(),
    salonPhotos: jest.fn<BusinessApi['salonPhotos']>(),
    addSalonPhoto: jest.fn<BusinessApi['addSalonPhoto']>(),
    absoluteUrl: (url: string) => url,
  };
  await act(async () =>
    root.render(
      createElement(SalonScreen, {
        api: api as unknown as BusinessApi,
        locale: 'en',
        t,
        salon: {
          role: 'owner',
          orgId: 'org',
          orgName: 'Company',
          locationId: 'loc',
          locationName: 'Studio',
          city: location.city,
          currency: 'PLN',
        },
        onRenamed: jest.fn(),
        openTeam: jest.fn(),
        openServices: jest.fn(),
        onBack: jest.fn(),
      }),
    ),
  );
  return api;
}

it('keeps the empty country result after a retry even when the previous visit finishes late', async () => {
  const api = await open();
  let finish!: (rows: LocationCountry[]) => void;
  api.locationCountries
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([warsaw, prague]);
  await press(s.country);
  await press('‹ ' + t.navigation.settings);
  await press(s.country);
  expect(visible(t.error.network)).toBe(true);
  await press(t.retry);
  expect(visible(t.error.network)).toBe(false);
  expect(visible(t.salonCountry.unavailable)).toBe(true);
  await act(async () => finish([warsaw]));
  expect(visible(t.salonCountry.unavailable)).toBe(true);
  await press(t.day.refresh);
  await press(s.choiceChange + ': ' + t.salonCountry.location);
  expect(control(prague.name)).toBeDefined();
  expect(api.locationCountries).toHaveBeenCalledTimes(4);
});

it('does not validate a country response after the screen closes', async () => {
  const api = await open();
  let finish!: (rows: LocationCountry[]) => void;
  api.locationCountries.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await press(s.country);
  expect(api.locationCountries).toHaveBeenCalledTimes(1);
  await act(async () => root.render(null));
  const read = jest.fn(() => warsaw.country);
  await act(async () =>
    finish([
      {
        ...warsaw,
        get country() {
          return read();
        },
      },
    ]),
  );
  expect(read).not.toHaveBeenCalled();
});

it('retries a failed gallery read and ignores a late failure from the closed section', async () => {
  const api = await open();
  let fail!: (error: Error) => void;
  api.salonPhotos
    .mockReturnValueOnce(
      new Promise((_, reject) => {
        fail = reject;
      }),
    )
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce([]);
  await press(s.photos);
  await press('‹ ' + t.navigation.settings);
  await press(s.photos);
  expect(visible(t.error.network)).toBe(true);
  expect(visible(s.photosNone)).toBe(false);
  await press(t.day.refresh);
  expect(visible(s.photosNone)).toBe(true);
  await act(async () => fail(new TypeError('offline')));
  expect(visible(t.error.network)).toBe(false);
  expect(visible(s.photosNone)).toBe(true);
  expect(api.salonPhotos).toHaveBeenCalledTimes(3);
});

it('stops the batch if the first upload completes after leaving the screen', async () => {
  const api = await open();
  api.salonPhotos.mockResolvedValue([]);
  let finish!: (photo: SalonPhoto) => void;
  api.addSalonPhoto.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await press(s.photos);
  pickPhotos.mockResolvedValueOnce({ assets: [{ uri: 'first' }, { uri: 'second' }] });
  const fetchImage = jest
    .spyOn(globalThis, 'fetch')
    .mockImplementation(
      async () => ({ blob: async () => new Blob(['image'], { type: 'image/jpeg' }) }) as Response,
    );
  try {
    await act(async () => {
      control(s.photoAdd).onPress!();
    });
    expect(api.addSalonPhoto).toHaveBeenCalledTimes(1);
    await act(async () => root.render(null));
    await act(async () =>
      finish({
        id: 'first',
        url: '/first',
        sizeBytes: 5,
        contentType: 'image/jpeg',
        createdAt: '2026-01-01',
      }),
    );
    expect(fetchImage).toHaveBeenCalledTimes(1);
    expect(api.addSalonPhoto).toHaveBeenCalledTimes(1);
  } finally {
    fetchImage.mockRestore();
  }
});
