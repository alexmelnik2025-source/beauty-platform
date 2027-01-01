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
import { DICTIONARIES, fill } from '../src/i18n';
import { maySeeSalon } from '../src/salon';
import { SalonScreen } from '../src/screens/SalonScreen';
import { SalonDraft } from '../src/screens/SalonDraft';
import { createDraftStore, FormDrafts } from '../src/formDrafts';
import { countryName } from '../src/country';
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
  KeyboardAvoidingView: MockView,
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
  /** Edits kept from an earlier visit to the settings. */
  const remember = (edits: Partial<SalonDraft['values']>) => {
    const draft = SalonDraft.restore(location, null);
    for (const [key, value] of Object.entries(edits))
      draft.change(key as keyof typeof edits, value as never);
    store.set(`salon.settings.${location.id}`, null, draft.storedEdits as never);
  };
  return { api, t, open, remember, onRenamed, salon };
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
    // One button and no words about unsaved changes (owner 01.01.2027).
    expect(control(s.save)).toMatchObject({ disabled: false });
    for (const label of [t.settings.dontSave, t.settings.close])
      expect([...mounted].some((p) => p.accessibilityLabel === label)).toBe(false);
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
  const { api, t, open, remember } = setup('en');
  remember({ phone: '601 123 456' });
  await open();
  await press(t.salon.country);
  await press(t.salon.choiceChange + ': ' + t.salonCountry.location);
  await press(prague.name);
  expect(control(t.salon.currency + ': CZK')).toBeDefined();
  expect([...mounted].some((p) => p.children === t.salon.phone + ' · +420')).toBe(true);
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
    const { api, t, open, remember } = setup();
    remember({ city: 'Łódź', onlineBookingEnabled: true });
    const updated = { ...location, version: 4, bookingTerms, privacyPolicy };
    api.location.mockResolvedValueOnce(updated);
    await open();
    await press(t.navigation.salonDetails);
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
    const { api, t, open, remember } = setup();
    api.salonProfileSteps.mockResolvedValue({ [step]: false });
    remember({ city: 'Łódź' });
    await open();
    await press(t.setup.todoLabel + ' · ' + t.salonProfile[step]);
    expect(mounted.size).toBe(0);
    await open();
    await press(t.navigation.salonDetails);
    expect(control(t.salon.city)).toMatchObject({ value: 'Łódź' });
  },
);

it('stops a restored draft before it overwrites the same field changed on the web', async () => {
  const { api, t, open, remember } = setup();
  remember({ name: 'Mobile' });
  api.location.mockResolvedValueOnce({ ...location, name: 'Web', version: 4 });
  await open();
  await press(t.navigation.salonDetails);
  await press(t.salon.save);
  expect(api.updateLocation).not.toHaveBeenCalled();
  expect(alerts()).toContain(t.salon.changedMeanwhile);
  expect(control(t.salon.name)).toMatchObject({ value: 'Mobile' });
  await press('‹ ' + t.navigation.settings);
  expect([...mounted].some((p) => p.children === t.settings.changed.details)).toBe(true);
  await press(t.settings.dontSave);
  await press(t.navigation.salonDetails);
  expect(control(t.salon.name)).toMatchObject({ value: 'Web' });
});

it('leaves a section only after its changes are saved, and stays when the save fails', async () => {
  const { api, t, open } = setup();
  await open();
  await press(t.navigation.salonDetails);
  edit(t.salon.city, 'Łódź');
  const back = '‹ ' + t.navigation.settings;
  const saveInSheet = () =>
    act(async () => {
      const buttons = [...mounted].filter((p) => p.accessibilityLabel === t.settings.save);
      expect(buttons).toHaveLength(2);
      await buttons.find((p) => parents.get(p) === parents.get(control(t.settings.dontSave)))!
        .onPress!();
    });
  api.updateLocation.mockRejectedValueOnce(new ApiError(500, 'down'));
  await press(back);
  await saveInSheet();
  expect(control(t.salon.city)).toMatchObject({ value: 'Łódź' });
  expect([...mounted].some((p) => p.accessibilityLabel === t.settings.dontSave)).toBe(false);
  api.updateLocation.mockResolvedValueOnce({ ...location, city: 'Łódź', version: 4 });
  await press(back);
  await saveInSheet();
  expect(api.updateLocation).toHaveBeenCalledTimes(2);
  expect(control(t.navigation.salonDetails).onPress).toBeDefined();
  expect([...mounted].some((p) => p.accessibilityLabel === t.salon.city)).toBe(false);
});

it.each(['phone', 'email', 'country'] as const)(
  'says near the field why %s has to stay while clients book online',
  async (kept) => {
    const { api, t, open } = setup();
    const w = t.settings.legal;
    api.location.mockResolvedValueOnce({
      ...location,
      onlineBookingEnabled: true,
      phone: kept === 'phone' ? '+48600100200' : null,
      email: kept === 'email' ? 'studio@example.com' : null,
    });
    await open();
    api.updateLocation.mockRejectedValueOnce(
      new ApiError(422, 'Missing texts', 'LEGAL_TEXTS_REQUIRED'),
    );
    if (kept === 'country') {
      await press(t.salon.country);
      await press(t.salon.choiceChange + ': ' + t.salonCountry.location);
      await press(countryName('CZ', 'pl'));
      await press(t.salon.save);
      expect(alerts().flat().join('')).toContain(w.keepCountry);
      return;
    }
    const label = kept === 'phone' ? t.salon.phone : t.clientCard.email;
    await press(t.navigation.salonDetails);
    edit(label, '');
    await press(t.salon.save);
    expectFieldError(label, w.keepContact);
    edit(label, kept === 'phone' ? '600100200' : 'studio@example.com');
    expect(alerts()).toEqual([]);
  },
);

it('says at the country that amounts cannot change their currency, and keeps the choice', async () => {
  const { api, t, open } = setup();
  await open();
  await press(t.salon.country);
  await press(t.salon.choiceChange + ': ' + t.salonCountry.location);
  await press(countryName('CZ', 'pl'));
  api.updateLocation.mockRejectedValueOnce(
    new ApiError(422, 'Amounts', 'CURRENCY_LOCKED', [{ path: 'country', message: 'PLN' }]),
  );
  await press(t.salon.save);
  expect(alerts().flat().join('')).toContain(
    fill(t.salonCountry.currencyLocked, { currency: 'PLN' }),
  );
  expect(alerts().flat().join('')).not.toContain(t.salonCountry.invalid);
  await press(t.salon.choiceChange + ': ' + t.salonCountry.location);
  await press(countryName('PL', 'pl'));
  expect(alerts()).toEqual([]);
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

const texts = { bookingTerms: '## Terms', privacyPolicy: '## Privacy', missing: [] as string[] };
const company = { name: 'Studio sp. z o.o.', nip: '5260001246', address: 'Rynek 1' };
function legal(...args: Parameters<typeof setup>) {
  const screen = setup(...args);
  const legalTemplates = jest.fn(async () => texts);
  Object.assign(screen.api, { legalTemplates, organization: async () => company });
  return { ...screen, legalTemplates, w: screen.t.settings.legal };
}

it.each(locales)('shows the ready texts again after a failed read (%s)', async (locale) => {
  const { t, open, legalTemplates, w } = legal(locale);
  legalTemplates.mockRejectedValueOnce(new TypeError('offline'));
  await open();
  await press(w.title);
  expect(alerts()).toContain(t.error.network);
  expect([...mounted].some((p) => p.accessibilityLabel === w.terms + ': ' + w.base)).toBe(false);
  await press(t.retry);
  expect(legalTemplates).toHaveBeenCalledTimes(2);
  expect(control(w.company + ': ' + w.filled)).toMatchObject({ disabled: false });
  await press(w.terms + ': ' + w.base);
  expect([...mounted].some((p) => String(p.children) === 'Terms')).toBe(true);
});

it('asks before losing an edited text and returns to the ready one without a write', async () => {
  const { api, t, open, w } = legal();
  await open();
  await press(w.title);
  await press(w.terms + ': ' + w.base);
  await press(w.edit);
  expect(control(w.terms)).toMatchObject({ value: '## Terms' });
  edit(w.terms, 'Own text');
  await press('‹ ' + t.settings.back);
  expect([...mounted].some((p) => p.children === t.settings.changed.bookingTerms)).toBe(true);
  await press(t.settings.dontSave);
  await press(w.edit);
  expect(control(w.terms)).toMatchObject({ value: '## Terms' });
  edit(w.terms, 'Own text');
  await press(w.restore);
  expect(control(w.terms)).toMatchObject({ value: '## Terms' });
  expect([...mounted].some((p) => p.accessibilityLabel === t.settings.save)).toBe(false);
  expect(api.updateLocation).not.toHaveBeenCalled();
});

it.each(locales)('keeps a cleared text required outside Poland (%s)', async (locale) => {
  const { api, t, open, w } = legal(locale);
  api.location.mockResolvedValueOnce({
    ...location,
    country: 'CZ',
    onlineBookingEnabled: true,
    bookingTerms: 'Terms',
    privacyPolicy: 'Privacy',
  });
  await open();
  await press(w.title);
  await press(w.privacy + ': ' + w.own);
  await press(w.edit);
  edit(w.privacy, '');
  api.updateLocation.mockRejectedValueOnce(
    new ApiError(422, 'Missing texts', 'LEGAL_TEXTS_REQUIRED'),
  );
  await press(t.settings.save);
  expect(api.updateLocation).toHaveBeenCalledTimes(1);
  expect(alerts()).toEqual([w.needTexts]);
  edit(w.privacy, 'Updated');
  expect(alerts()).toEqual([]);
});

it('leads from online booking to the missing company details', async () => {
  const { api, t, open, legalTemplates, w } = legal();
  legalTemplates.mockResolvedValue({ ...texts, missing: ['{NIP}'] });
  await open();
  await press(t.salon.online);
  act(() => control(t.salon.online).onValueChange!(true));
  api.updateLocation.mockRejectedValueOnce(
    new ApiError(422, 'Missing texts', 'LEGAL_TEXTS_REQUIRED'),
  );
  await press(t.salon.save);
  expect(alerts()).toEqual([w.needCompany]);
  expect(control(w.company + ': ' + w.fillIn)).toMatchObject({ disabled: false });
});
