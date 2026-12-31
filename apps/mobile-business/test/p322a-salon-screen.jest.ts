import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import {
  act,
  createContext,
  createElement,
  useContext,
  useLayoutEffect,
  type ReactNode,
} from 'react';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { type BusinessApi, type Location } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { placeWords } from '../src/screens/SalonPlace';
import { SalonScreen } from '../src/screens/SalonScreen';

import { warsaw, prague } from './salonCountries';

type Control = {
  children?: ReactNode;
  accessibilityLabel?: string;
  allowFontScaling?: boolean;
  maxFontSizeMultiplier?: number;
  nativeID?: string;
  role?: string;
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
  onValueChange?: (on: boolean) => void;
  onChangeText?: (text: string) => void;
};
const mounted = new Set<Control>();
const Parent = createContext<Control | null>(null);
const parents = new WeakMap<Control, Control>();
function useMounted(props: Control) {
  const parent = useContext(Parent);
  useLayoutEffect(() => {
    if (parent) parents.set(props, parent);
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props, parent]);
}
function MockView(props: Control) {
  useMounted(props);
  return createElement(Parent.Provider, { value: props }, props.children);
}
function MockText(props: Control) {
  useMounted(props);
  return null;
}

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
  Modal: MockView,
  Switch: MockText,
  View: MockView,
  ScrollView: MockView,
  Pressable: MockView,
  Text: MockText,
  TextInput: MockText,
  ActivityIndicator: () => null,
}));
const lookup = jest.fn<() => Promise<unknown>>();
jest.mock('../src/placeByAddress', () => ({ findsPlaces: true, placeByAddress: () => lookup() }));
jest.mock('expo-image-picker', () => ({}));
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
  lookup.mockReset();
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
const locales = ['pl', 'en', 'uk', 'ru'] as const;
function setup(locale: (typeof locales)[number] = 'pl', role: 'owner' | 'staff' = 'owner') {
  const t = DICTIONARIES[locale];
  const api = {
    location: jest.fn(async () => location),
    locations: jest.fn(async () => [location]),
    locationCountries: async () => [warsaw, prague],
    salonProfileSteps: jest
      .fn<() => Promise<Partial<Record<'services' | 'hours', boolean>> | null>>()
      .mockResolvedValue(null),
    updateLocation: jest.fn<BusinessApi['updateLocation']>(),
  };
  const onRenamed = jest.fn();
  const salon = {
    role,
    orgId: 'org',
    orgName: 'Company',
    locationId: 'loc',
    locationName: 'Old name',
    city: location.city,
    currency: 'PLN',
  };
  const open = () =>
    act(async () =>
      root.render(
        createElement(SalonScreen, {
          api: api as unknown as BusinessApi,
          locale,
          t,
          salon,
          onRenamed,
          onBack: jest.fn(),
        }),
      ),
    );
  return { api, t, open, onRenamed };
}
it.each(locales)(
  'links the coordinate error to its field and clears it after lookup at 320px / 200%% (%s)',
  async (locale) => {
    const { open, t, api } = setup(locale);
    const s = t.salon;
    await open();
    await press(t.navigation.salonDetails);
    edit(s.map, '91, 20');
    const buttons = parents.get(control(s.save))!;
    expect(StyleSheet.flatten(buttons.style)).toMatchObject({ flexWrap: 'wrap', maxWidth: '100%' });
    expect(control(s.map).allowFontScaling).not.toBe(false);
    expect(control(s.map).maxFontSizeMultiplier || Infinity).toBeGreaterThanOrEqual(2);
    await press(s.save);
    expect(api.updateLocation).not.toHaveBeenCalled();
    expect(alerts()).toEqual(['! ' + s.badCoordinates]);
    expect(control(s.map)).toMatchObject({
      'aria-invalid': true,
      'aria-describedby': 'salon-error-coordinates',
      accessibilityHint: s.badCoordinates,
    });
    lookup.mockResolvedValueOnce({ latitude: 52, longitude: 21 });
    await press(placeWords[locale].find);
    expect(control(s.map)).toMatchObject({ value: '52, 21', 'aria-invalid': false });
    expect(alerts()).toEqual([]);
  },
);

it.each([null, { ...location, city: undefined }])(
  'retries an incomplete read without reusing the cached response %#',
  async (response) => {
    const { open, t, api } = setup();
    api.location.mockResolvedValueOnce(response as unknown as Location);
    await open();
    await press(t.day.refresh);
    expect(api.location).toHaveBeenCalledTimes(2);
    await press(t.navigation.salonDetails);
    expect(control(t.salon.city)).toMatchObject({ value: location.city });
  },
);

it.each([new TypeError('offline'), { name: 'New', id: 'loc', version: 4 }])(
  'keeps edits on double save and verifies a lost or incomplete reply before retry %#',
  async (response) => {
    const { api, t, open, onRenamed } = setup();
    await open();
    await press(t.navigation.salonDetails);
    edit(t.salon.name, 'New');
    if (response instanceof Error) api.updateLocation.mockRejectedValueOnce(response);
    else api.updateLocation.mockResolvedValueOnce(response as Location);
    const save = control(t.salon.save).onPress!;
    await act(async () => {
      save();
      save();
    });
    expect(api.updateLocation).toHaveBeenCalledTimes(1);
    expect(onRenamed).not.toHaveBeenCalled();
    expect(alerts()).toEqual([t.error.network]);
    expect(control(t.salon.name)).toMatchObject({ value: 'New' });
    const saved = { ...location, name: 'New', version: 4 };
    api.locations.mockResolvedValueOnce([saved]);
    api.location.mockResolvedValueOnce(saved);
    await press(t.salon.save);
    expect(api.locations).toHaveBeenCalledTimes(1);
    expect(api.updateLocation).toHaveBeenCalledTimes(1);
    expect(onRenamed.mock.calls).toEqual([['New']]);
    expect(alerts()).toEqual([]);
  },
);

it('ignores a stale lookup after editing the city and retries after a failure', async () => {
  const { open, t } = setup();
  await open();
  await press(t.navigation.salonDetails);
  const w = placeWords.pl;
  let finish!: (result: unknown) => void;
  lookup.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  act(() => {
    void control(w.find).onPress!();
  });
  edit(t.salon.city, 'Kraków');
  await act(async () => finish({ latitude: 52, longitude: 21 }));
  expect(control(t.salon.map)).toMatchObject({ value: '' });
  lookup
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce({ latitude: 50, longitude: 20 });
  await press(w.find);
  expect([...mounted]).toContainEqual(expect.objectContaining({ children: w.failed }));
  await press(w.find);
  expect(control(t.salon.map)).toMatchObject({ value: '50, 20' });
});

it('does not replace manual coordinates with an incomplete lookup', async () => {
  const { open, t } = setup();
  await open();
  await press(t.navigation.salonDetails);
  edit(t.salon.map, '50, 20');
  lookup.mockResolvedValueOnce({ latitude: 52 });
  await press(placeWords.pl.find);
  expect(control(t.salon.map)).toMatchObject({ value: '50, 20' });
});

it('retries the same edit once when the reply omits the edited field and the version did not advance', async () => {
  const { api, t, open } = setup();
  await open();
  await press(t.navigation.salonDetails);
  const email = 'salon@example.com';
  edit(t.clientCard.email, email);
  const partial: Partial<Location> = { ...location };
  delete partial.email;
  api.updateLocation
    .mockResolvedValueOnce(partial as Location)
    .mockResolvedValueOnce({ ...location, email, version: 4 });
  await press(t.salon.save);
  expect(control(t.clientCard.email)).toMatchObject({ value: email });
  expect(alerts()).toEqual([t.error.network]);
  await press(t.salon.save);
  expect(api.locations).toHaveBeenCalledTimes(1);
  expect(api.updateLocation.mock.calls).toEqual([
    ['org', 'loc', 3, { email }],
    ['org', 'loc', 3, { email }],
  ]);
  expect(alerts()).toEqual([]);
});
