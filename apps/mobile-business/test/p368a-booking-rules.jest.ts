import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { StyleSheet, type TextInputProps } from 'react-native';
import { ApiError, type BusinessApi, type Location } from '../src/api';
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

async function openRules(words = t) {
  const api = {
    location: async () => location,
    locations: jest.fn(async () => [location]),
    locationCountries: async () => [warsaw],
    salonProfileSteps: async () => null,
    updateLocation: jest.fn<BusinessApi['updateLocation']>(),
  };
  await act(async () =>
    root.render(
      createElement(SalonScreen, {
        api: api as unknown as BusinessApi,
        locale: 'en',
        t: words,
        salon,
        onRenamed: jest.fn(),
        openTeam: jest.fn(),
        openServices: jest.fn(),
        onBack: jest.fn(),
      }),
    ),
  );
  await press(s.rules);
  return api.updateLocation;
}

const w = t.settings.rules;
function visible(label: string) {
  return [...mounted].some((p) => p.accessibilityLabel === label);
}

it.each([
  [w.lead + ': 1 hour before', w.badTime],
  [w.deadline + ': 2 hours before', w.badTime],
  [w.horizon + ': for 30 days', w.badDays],
] as const)('rejects empty custom input without overwriting %s', async (row, error) => {
  const update = await openRules();
  await press(row);
  await press(t.settings.other);
  edit(w.amount, '');
  await press(t.settings.done);
  expect(control(w.amount)['aria-invalid']).toBe(true);
  expect(alerts().flat().join('')).toContain(error);
  await press(t.settings.close);
  expect(visible(row)).toBe(true);
  expect(visible(s.save)).toBe(false);
  expect(update).not.toHaveBeenCalled();
});

it('retries the same zero and maximum values after a failed save', async () => {
  const update = await openRules();
  await press(w.lead + ': 1 hour before');
  await press(t.settings.other);
  edit(w.amount, '0');
  await press(t.settings.done);
  await press(w.deadline + ': 2 hours before');
  await press(t.settings.other);
  await press(w.units.day);
  edit(w.amount, '7');
  await press(t.settings.done);
  await press(w.horizon + ': for 30 days');
  await press(t.settings.other);
  edit(w.amount, '0');
  await press(t.settings.done);
  expect(control(w.amount)['aria-invalid']).toBe(true);
  edit(w.amount, '365');
  expect(control(w.amount)['aria-invalid']).toBe(false);
  await press(t.settings.done);
  const changes = {
    minLeadMinutes: 0,
    clientCancelDeadlineMinutes: 10080,
    bookingHorizonDays: 365,
  };
  update
    .mockRejectedValueOnce(new ApiError(503, 'unavailable'))
    .mockResolvedValueOnce({ ...location, ...changes, version: 4 });
  await press(s.save);
  expect(alerts()).toContain(t.error.generic);
  expect(control(w.lead + ': ' + w.beforeZero).accessibilityHint).toBe(w.leadZero);
  expect(visible(w.deadline + ': 7 days before')).toBe(true);
  expect(visible(w.horizon + ': for 365 days')).toBe(true);
  await press(s.save);
  const request = ['org', 'loc', 3, changes];
  expect(update.mock.calls).toEqual([request, request]);
  expect(alerts()).not.toContain(t.error.generic);
  expect(visible(s.save)).toBe(false);
});

it('keeps a newer slot step when the first save finishes and sends only the outstanding change', async () => {
  const update = await openRules();
  await press(w.step + ': every 15 min');
  await press('Every 30 minutes');
  await press(w.lead + ': 1 hour before');
  await press(w.visitZero);
  let finish!: (result: Location) => void;
  update.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await act(async () => {
    control(s.save).onPress!();
  });
  const first = { slotStepMinutes: 30, minLeadMinutes: 0 };
  expect(update.mock.calls).toEqual([['org', 'loc', 3, first]]);
  await press(w.step + ': every 30 min');
  await press('Every 15 minutes');
  const saved = { ...location, ...first, version: 4 };
  await act(async () => finish(saved));
  expect(visible(w.step + ': every 15 min')).toBe(true);
  update.mockResolvedValueOnce({ ...saved, slotStepMinutes: 15, version: 5 });
  await press(s.save);
  expect(update.mock.calls).toEqual([
    ['org', 'loc', 3, first],
    ['org', 'loc', 4, { slotStepMinutes: 15 }],
  ]);
  expect(visible(s.save)).toBe(false);
});

it('allows long rule text and options to wrap at 320px with 200% font scale', async () => {
  const lead = w.lead.repeat(8);
  const visitZero = w.visitZero.repeat(8);
  await openRules({ ...t, settings: { ...t.settings, rules: { ...w, lead, visitZero } } });
  const row = lead + ': 1 hour before';
  const hint = control(row).accessibilityHint;
  expect(hint).toContain('14:00');
  function scalable(text: string) {
    const line = [...mounted].find((p) => p.children === text);
    expect(line).toBeDefined();
    expect(line?.allowFontScaling).not.toBe(false);
    expect(line?.numberOfLines).toBeUndefined();
    const style = StyleSheet.flatten(line?.style);
    expect(style?.height).toBeUndefined();
    return style;
  }
  scalable(lead);
  scalable(hint!);
  expect(scalable('1 hour before')?.flexShrink).toBe(1);
  await press(row);
  expect(scalable(visitZero)?.flexShrink).toBe(1);
  await press(visitZero);
  expect(control(lead + ': ' + w.beforeZero).accessibilityHint).toBe(w.leadZero);
});
