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
import { ApiError, type BusinessApi, type Location } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { maySeeSalon } from '../src/salon';
import { SalonScreen } from '../src/screens/SalonScreen';
import { createDraftStore, FormDrafts } from '../src/formDrafts';
import { locationCache } from '../src/screens/MessagesScreen';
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
  Text: MockText,
  TextInput: MockText,
  ActivityIndicator: () => null,
}));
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
  const store = createDraftStore();
  const leave = jest.fn(() => root.render(null));
  const open = () =>
    act(async () =>
      root.render(
        createElement(FormDrafts, {
          store,
          children: createElement(SalonScreen, {
            api: api as unknown as BusinessApi,
            locale,
            t,
            salon,
            onRenamed,
            openTeam: leave,
            openServices: leave,
            onBack: jest.fn(),
          }),
        }),
      ),
    );
  return { api, t, open, onRenamed, salon };
}

it.each(locales)(
  'loads details and saves only edited fields at 320 px with large text (%s)',
  async (locale) => {
    const { api, t, open, onRenamed } = setup(locale);
    const s = t.salon;
    let finish!: (data: Location) => void;
    api.location.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    await open();
    expect(api.location.mock.calls).toEqual([['org', 'loc']]);
    expect([...mounted]).toContainEqual(expect.objectContaining({ children: t.loading }));
    await act(async () => finish(location));
    expect(control(t.navigation.salonDetails)).toMatchObject({
      accessibilityHint: expect.stringContaining(location.name),
    });
    await press(t.navigation.salonDetails);
    for (const [label, value] of [
      [s.name, location.name],
      [s.address, location.addressLine],
    ] as const) {
      const input = control(label);
      expect(input).toMatchObject({ value, multiline: true, scrollEnabled: false });
      expect(input.allowFontScaling).not.toBe(false);
      expect(input.maxFontSizeMultiplier || Infinity).toBeGreaterThanOrEqual(2);
      expect(StyleSheet.flatten(input.style)?.height).toBeUndefined();
      expect(StyleSheet.flatten(input.style)).toMatchObject({ minWidth: 0, maxWidth: '100%' });
    }
    const name = 'Studio Fryzur i Pielęgnacji Włosów na Starym Mieście';
    edit(s.name, ' ' + name + ' ');
    edit(s.city, 'Łódź');
    const buttons = parents.get(control(s.save))!;
    expect(parents.get(control(t.navigation.discard))).toBe(buttons);
    expect(StyleSheet.flatten(buttons.style)).toMatchObject({ flexWrap: 'wrap', maxWidth: '100%' });
    expect(StyleSheet.flatten(parents.get(buttons)?.style)).toMatchObject({ flexWrap: 'wrap' });
    api.updateLocation.mockResolvedValueOnce({ ...location, name, city: 'Łódź', version: 4 });
    await press(s.save);
    expect(api.updateLocation.mock.calls).toEqual([['org', 'loc', 3, { name, city: 'Łódź' }]]);
    expect(onRenamed.mock.calls).toEqual([[name]]);
    expect([...mounted]).toContainEqual(
      expect.objectContaining({ role: 'status', children: s.saved }),
    );
    expect([...mounted].some((p) => p.accessibilityLabel === s.save)).toBe(false);
  },
);

it.each(['owner', 'staff'] as const)(
  'checks the salon entry and accounting access for %s',
  async (role) => {
    const { open, t } = setup('pl', role);
    expect(maySeeSalon(role)).toBe(role === 'owner');
    await open();
    expect(control(t.navigation.salonDetails).onPress).toBeDefined();
    expect([...mounted].some((p) => p.accessibilityLabel === t.accounting.mode)).toBe(
      role === 'owner',
    );
    if (role === 'owner') {
      await press(t.accounting.mode);
      expect(control(t.accounting.control)).toMatchObject({ 'aria-checked': false });
    }
  },
);

it.each(locales)('retries a failed read and clears the network alert (%s)', async (locale) => {
  const { api, t, open } = setup(locale);
  api.location.mockRejectedValueOnce(new TypeError('offline'));
  await open();
  expect(alerts()).toEqual([t.error.network]);
  await press(t.day.refresh);
  expect(api.location.mock.calls).toEqual([
    ['org', 'loc'],
    ['org', 'loc'],
  ]);
  expect(alerts()).toEqual([]);
  await press(t.navigation.salonDetails);
  expect(control(t.salon.name)).toMatchObject({ value: location.name });
});

function expectFieldError(label: string, message: string) {
  const input = control(label);
  const alert = [...mounted].find((p) => p.role === 'alert')!;
  expect(alerts()).toEqual(['! ' + message]);
  const wrapper = parents.get(alert)!;
  expect(wrapper.nativeID).toBeTruthy();
  expect(parents.get(wrapper)).toBe(parents.get(input));
  expect(input).toMatchObject({
    'aria-invalid': true,
    'aria-describedby': wrapper.nativeID,
    accessibilityHint: message,
  });
}

it.each(locales)(
  'links local and server errors to their fields until edited (%s)',
  async (locale) => {
    const { api, t, open, onRenamed } = setup(locale);
    const s = t.salon;
    await open();
    await press(t.navigation.salonDetails);
    edit(s.name, '   ');
    await press(s.save);
    expectFieldError(s.name, s.badName);
    expect(api.updateLocation).not.toHaveBeenCalled();
    edit(s.name, 'Studio Plus');
    expect(alerts()).toEqual([]);
    expect(control(s.name)).toMatchObject({ 'aria-invalid': false });
    edit(s.address, 'Rynek 2');
    api.updateLocation.mockRejectedValueOnce(
      new ApiError(422, 'invalid', 'VALIDATION_ERROR', [
        { path: 'addressLine', message: 'invalid' },
      ]),
    );
    await press(s.save);
    expectFieldError(s.address, s.badAddress);
    expect(onRenamed).not.toHaveBeenCalled();
    edit(s.address, 'Rynek 3');
    expect(alerts()).toEqual([]);
    expect(control(s.address)).toMatchObject({ 'aria-invalid': false });
    expect(control(s.name)).toMatchObject({ value: 'Studio Plus' });
  },
);

it('checks the server version before retrying a lost save response and avoids a duplicate write', async () => {
  const { api, t, open, onRenamed } = setup();
  const name = 'Studio Plus';
  const saved = { ...location, name, version: 4 };
  await open();
  await press(t.navigation.salonDetails);
  edit(t.salon.name, name);
  api.updateLocation.mockRejectedValueOnce(new TypeError('offline'));
  await press(t.salon.save);
  expect(alerts()).toEqual([t.error.network]);
  expect(control(t.salon.name)).toMatchObject({ value: name });
  expect(onRenamed).not.toHaveBeenCalled();
  api.locations.mockResolvedValueOnce([saved]);
  api.location.mockResolvedValueOnce(saved);
  await press(t.salon.save);
  expect(api.locations).toHaveBeenCalledWith('org');
  expect(api.location).toHaveBeenCalledTimes(2);
  expect(api.updateLocation.mock.calls).toEqual([['org', 'loc', 3, { name }]]);
  expect(alerts()).toEqual([]);
  expect(onRenamed.mock.calls).toEqual([[name]]);
  expect([...mounted]).toContainEqual(
    expect.objectContaining({ role: 'status', children: t.salon.saved }),
  );
});

it('changes the time zone with the country before normalizing a local phone', async () => {
  const { api, t, open } = setup('en');
  await open();
  await press(t.salon.country);
  await press(t.salon.choiceChange + ': ' + t.salonCountry.location);
  await press(prague.name);
  await press('‹ ' + t.navigation.settings);
  await press(t.navigation.salonDetails);
  edit(t.salon.phone, '601 123 456');
  api.updateLocation.mockResolvedValueOnce({
    ...location,
    ...prague,
    name: location.name,
    phone: '+420601123456',
  });
  await press(t.salon.save);
  expect(api.updateLocation.mock.calls[0]?.[3]).toEqual({
    country: 'CZ',
    currency: 'CZK',
    timezone: 'Europe/Prague',
    phone: '+420601123456',
  });
});

it.each([
  { bookingTerms: 'Updated terms', privacyPolicy: null, enable: false },
  { bookingTerms: null, privacyPolicy: 'Updated policy', enable: false },
  { bookingTerms: null, privacyPolicy: null, enable: true },
])(
  'restores booking activation only for unchanged terms ($bookingTerms, $privacyPolicy)',
  async ({ bookingTerms, privacyPolicy, enable }) => {
    const { api, t, open, salon } = setup();
    await open();
    await press(t.navigation.salonDetails);
    edit(t.salon.city, 'Łódź');
    await press('‹ ' + t.navigation.settings);
    await press(t.salon.online);
    act(() =>
      (control(t.salon.online) as { onValueChange: (value: boolean) => void }).onValueChange(true),
    );
    await press('‹ ' + t.navigation.settings);
    await press(t.salon.back);
    act(() => root.render(null));
    locationCache.clear(salon);
    const updated = { ...location, version: 4, bookingTerms, privacyPolicy };
    api.location.mockResolvedValueOnce(updated);
    await open();
    api.updateLocation.mockResolvedValueOnce({ ...updated, city: 'Łódź' });
    await press(t.salon.save);
    expect(api.updateLocation.mock.calls[0]?.[3]).toEqual(
      enable ? { city: 'Łódź', onlineBookingEnabled: true } : { city: 'Łódź' },
    );
  },
);

it.each(['services', 'hours'] as const)(
  'keeps unsaved details after leaving via the %s setup step',
  async (step) => {
    const { api, t, open } = setup();
    api.salonProfileSteps.mockResolvedValue({ [step]: false });
    await open();
    await press(t.navigation.salonDetails);
    edit(t.salon.city, 'Łódź');
    await press('‹ ' + t.navigation.settings);
    await press(t.setup.todoLabel + ' · ' + t.salonProfile[step]);
    expect(mounted.size).toBe(0);
    await open();
    await press(t.navigation.salonDetails);
    expect(control(t.salon.city)).toMatchObject({ value: 'Łódź' });
  },
);
