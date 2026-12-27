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
      expect(control(t.accounting.managers)).toMatchObject({ 'aria-checked': true });
      expect(control(t.accounting.reminder)).toMatchObject({ 'aria-checked': false });
      expect(control(t.accounting.required)).toMatchObject({ 'aria-checked': false });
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
  expect(control(t.salon.currency + ': CZK')).toBeDefined();
  expect([...mounted].some((p) => p.children === t.salon.phone + ' · +420')).toBe(true);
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

it('stops a restored draft before it overwrites the same field changed on the web', async () => {
  const { api, t, open, salon } = setup();
  await open();
  await press(t.navigation.salonDetails);
  edit(t.salon.name, 'Mobile');
  await press('‹ ' + t.navigation.settings);
  await press(t.salon.back);
  act(() => root.render(null));
  locationCache.clear(salon);
  api.location.mockResolvedValueOnce({ ...location, name: 'Web', version: 4 });
  await open();
  await press(t.navigation.salonDetails);
  await press(t.salon.save);
  expect(api.updateLocation).not.toHaveBeenCalled();
  expect(alerts()).toContain(t.salon.changedMeanwhile);
  expect(control(t.salon.name)).toMatchObject({ value: 'Mobile' });
  await press(t.navigation.discard);
  expect(control(t.salon.name)).toMatchObject({ value: 'Web' });
});

it('keeps a reverted field when the lost response confirmed two changes', async () => {
  const { api, t, open } = setup();
  await open();
  await press(t.navigation.salonDetails);
  const city = 'Łódź';
  const name = 'Studio Plus';
  edit(t.salon.name, name);
  edit(t.salon.city, city);
  api.updateLocation.mockRejectedValueOnce(new TypeError('offline'));
  const save = control(t.salon.save).onPress!;
  await act(async () => {
    save();
    save();
  });
  expect(api.updateLocation).toHaveBeenCalledTimes(1);
  edit(t.salon.name, location.name);
  const saved = { ...location, name, city, version: 4 };
  api.locations.mockResolvedValueOnce([saved]);
  api.location.mockResolvedValueOnce(saved);
  await press(t.salon.save);
  expect(control(t.salon.name)).toMatchObject({ value: location.name });
  expect(api.updateLocation).toHaveBeenCalledTimes(1);
  api.updateLocation.mockResolvedValueOnce({ ...saved, name: location.name, version: 5 });
  await press(t.salon.save);
  expect(api.updateLocation).toHaveBeenLastCalledWith('org', 'loc', 4, { name: location.name });
});

it('rejects a 20 MB image and resumes a capped batch after the fifth upload fails', async () => {
  const { api, t, open } = setup();
  const photos: { id: string; url: string }[] = [];
  const upload = jest.fn(async () => {
    if (upload.mock.calls.length === 5) throw new TypeError('offline');
    const id = String(photos.length);
    photos.push({ id, url: '/' + id });
    return photos[photos.length - 1]!;
  });
  Object.assign(api, {
    salonPhotos: async () => [...photos],
    addSalonPhoto: upload,
    absoluteUrl: (url: string) => url,
  });
  const fetchImage = jest.spyOn(globalThis, 'fetch').mockImplementation(
    async (uri) =>
      ({
        blob: async () => ({ type: 'image/jpeg', size: uri === 'large' ? 20 * 1024 * 1024 : 1024 }),
      }) as Response,
  );
  try {
    await open();
    await press(t.salon.photos);
    pickPhotos.mockResolvedValueOnce({ assets: [{ uri: 'large' }] });
    await press(t.salon.photoAdd);
    expect(alerts()).toContain(t.salon.photoTooLarge);
    expect(upload).not.toHaveBeenCalled();
    pickPhotos.mockResolvedValueOnce({
      assets: Array.from({ length: 12 }, (_, i) => ({ uri: String(i) })),
    });
    await press(t.salon.photoAdd);
    expect(photos).toHaveLength(4);
    expect(alerts()).toContain(t.error.network);
    await press(t.day.refresh);
    expect(photos).toHaveLength(10);
    expect(fetchImage.mock.calls.map(([uri]) => uri)).toEqual([
      'large',
      '0',
      '1',
      '2',
      '3',
      '4',
      '4',
      '5',
      '6',
      '7',
      '8',
      '9',
    ]);
  } finally {
    fetchImage.mockRestore();
  }
});

it('keeps the save action reachable for long input at 320 px and 200% text', async () => {
  const { t, open } = setup('ru');
  await open();
  await press(t.navigation.salonDetails);
  for (const [label, text, limit] of [
    [t.salon.name, 'Я'.repeat(120), 100],
    [t.salon.description, 'д'.repeat(5000), 1000],
    [t.salon.address, 'Рынок 1\nКорпус 2\nЭтаж 3', 200],
  ] as const) {
    const input = control(label);
    expect(input).toMatchObject({ maxLength: limit, multiline: true });
    edit(label, text.slice(0, limit));
    expect(control(label)).toMatchObject({ value: text.slice(0, limit) });
  }
  expect(control(t.salon.save)).toMatchObject({ disabled: false });
});

it('requests a template only once on a double tap and allows retry after failure', async () => {
  const {
    api,
    t: { salon: s },
    open,
  } = setup('en');
  const legalTemplates = jest.fn<BusinessApi['legalTemplates']>();
  let reject!: (error: Error) => void;
  legalTemplates.mockImplementation(
    () =>
      new Promise((_, fail) => {
        reject = fail;
      }),
  );
  Object.assign(api, { legalTemplates });
  await open();
  await press(s.legal);
  const label = s.useTemplate + ': ' + s.terms;
  const tap = control(label).onPress!;
  act(() => {
    void tap();
    void tap();
  });
  expect(legalTemplates).toHaveBeenCalledTimes(1);
  await act(async () => reject(new TypeError('offline')));
  expect(alerts()).toContain(DICTIONARIES.en.error.network);
  legalTemplates.mockResolvedValueOnce({
    bookingTerms: 'Terms',
    privacyPolicy: 'Privacy',
    missing: [],
  });
  await press(label);
  expect(control(s.terms)).toMatchObject({ value: 'Terms' });
});

it('cancels template replacement when the user edits the text awaiting confirmation', async () => {
  const {
    t: { salon: s },
    open,
  } = setup();
  await open();
  await press(s.legal);
  edit(s.terms, 'Original');
  const label = s.useTemplate + ': ' + s.terms;
  await press(label);
  expect(control(s.replaceYes)).toBeDefined();
  edit(s.terms, 'Revised');
  expect(control(label)).toBeDefined();
  expect(control(s.terms)).toMatchObject({ value: 'Revised' });
});

it.each(locales)(
  'links a required privacy policy error to the cleared field (%s)',
  async (locale) => {
    const {
      api,
      t: { salon: s },
      open,
    } = setup(locale);
    api.location.mockResolvedValueOnce({
      ...location,
      onlineBookingEnabled: true,
      bookingTerms: 'Terms',
      privacyPolicy: 'Privacy',
    });
    await open();
    await press(s.legal);
    edit(s.privacy, '');
    api.updateLocation.mockRejectedValueOnce(
      new ApiError(422, 'Missing texts', 'LEGAL_TEXTS_REQUIRED'),
    );
    await press(s.save);
    expect(api.updateLocation).toHaveBeenCalledTimes(1);
    expectFieldError(s.privacy, s.legalRequired);
    expect(control(s.terms)).not.toMatchObject({ 'aria-invalid': true });
    edit(s.privacy, 'Updated');
    expect(alerts()).toEqual([]);
  },
);

it('explains why both legal texts are needed and clears each error independently', async () => {
  const {
    api,
    t: { salon: s },
    open,
  } = setup();
  await open();
  await press(s.online);
  act(() => control(s.online).onValueChange!(true));
  api.updateLocation.mockRejectedValueOnce(
    new ApiError(422, 'Missing texts', 'LEGAL_TEXTS_REQUIRED'),
  );
  await press(s.save);
  expect([...mounted].some((p) => p.children === s.legalTexts)).toBe(true);
  expect(control(s.terms)).toMatchObject({ 'aria-invalid': true });
  expect(control(s.privacy)).toMatchObject({ 'aria-invalid': true });
  edit(s.terms, 'Terms');
  expectFieldError(s.privacy, s.legalRequired);
  expect([...mounted].some((p) => p.children === s.legalTexts)).toBe(false);
});
