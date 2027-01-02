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

async function openSection(section: string, saved = location, words = t) {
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
  await press(section);
  return { api, onRenamed };
}

const w = t.settings.rules;
const q = t.settings.questions;
function toggle(label: string, value: boolean) {
  act(() => control(label).onValueChange!(value));
}
function visible(label: string) {
  return [...mounted].some((p) => p.accessibilityLabel === label);
}

it('leaves missing cutoffs unselected and accepts a deliberate zero', async () => {
  const partial: Partial<Location> = { ...location };
  delete partial.minLeadMinutes;
  delete partial.clientCancelDeadlineMinutes;
  await openSection(s.rules, partial as Location);
  expect(control(w.deadline + ': —').accessibilityHint).toBe('');
  await press(w.lead + ': —');
  expect(control(w.visitZero).accessibilityState?.checked).toBe(false);
  await press(w.visitZero);
  expect(control(w.lead + ': ' + w.beforeZero).accessibilityHint).toBe(w.leadZero);
  expect(visible(w.deadline + ': —')).toBe(true);
});

it('corrects excessive notice and horizon without losing the custom choice', async () => {
  const { api } = await openSection(s.rules);
  await press(w.lead + ': 1 hour before');
  await press(t.settings.other);
  expect(control(w.units.hour).accessibilityState?.checked).toBe(true);
  edit(w.amount, '169');
  await press(t.settings.done);
  expect(control(w.amount)['aria-invalid']).toBe(true);
  await press(w.units.minute);
  expect(control(w.amount)['aria-invalid']).toBe(false);
  edit(w.amount, '10080');
  await press(t.settings.done);
  await press(w.lead + ': 7 days before');
  expect(control('7 days before the visit').accessibilityState?.checked).toBe(true);
  await press(t.settings.close);
  await press(w.horizon + ': for 30 days');
  await press(t.settings.other);
  expect(visible(w.units.minute)).toBe(false);
  edit(w.amount, '366');
  await press(t.settings.done);
  expect(control(w.amount)['aria-invalid']).toBe(true);
  edit(w.amount, '1');
  await press(t.settings.done);
  api.updateLocation.mockResolvedValueOnce({
    ...location,
    minLeadMinutes: 10080,
    bookingHorizonDays: 1,
    version: 4,
  });
  await press(s.save);
  expect(api.updateLocation.mock.calls).toEqual([
    ['org', 'loc', 3, { minLeadMinutes: 10080, bookingHorizonDays: 1 }],
  ]);
});

it('announces a rejected cancellation cutoff on its row and retries with the corrected limit', async () => {
  const { api } = await openSection(s.rules);
  await press(w.deadline + ': 2 hours before');
  await press(w.visitZero);
  const label = w.deadline + ': ' + w.beforeZero;
  expect(control(label).accessibilityHint).toBe(w.deadlineZero);
  api.updateLocation.mockRejectedValueOnce(
    new ApiError(400, 'invalid', undefined, [
      { path: 'clientCancelDeadlineMinutes', message: 'invalid' },
    ]),
  );
  await press(s.save);
  expect(control(label).accessibilityHint).toBe(s.badDeadline);
  expect(control(w.lead + ': 1 hour before').accessibilityHint).toContain('14:00');
  await press(label);
  await press('1 day before the visit');
  api.updateLocation.mockResolvedValueOnce({
    ...location,
    clientCancelDeadlineMinutes: 1440,
    version: 4,
  });
  await press(s.save);
  expect(api.updateLocation.mock.calls).toEqual([
    ['org', 'loc', 3, { clientCancelDeadlineMinutes: 0 }],
    ['org', 'loc', 3, { clientCancelDeadlineMinutes: 1440 }],
  ]);
  expect(visible(s.save)).toBe(false);
});

it('keeps long question labels and hints available at 320px and 200% font scale', async () => {
  const note = q.note.repeat(60);
  const noteHint = q.noteHint.repeat(60);
  const questions = { ...q, note, noteHint };
  await openSection(s.questions, location, { ...t, settings: { ...t.settings, questions } });
  for (const [label, hint] of [
    [note, noteHint],
    [q.mood, q.moodHint],
    [q.drinks, q.drinksHint],
  ] as const) {
    expect(control(label)).toMatchObject({ accessibilityHint: hint, value: false });
    for (const text of [label, hint]) {
      const line = [...mounted].find((p) => p.children === text);
      expect(line).toBeDefined();
      expect(line?.allowFontScaling).not.toBe(false);
      expect(line?.numberOfLines).toBeUndefined();
      expect(StyleSheet.flatten(line?.style)?.height).toBeUndefined();
    }
  }
  toggle(note, true);
  expect(control(note).value).toBe(true);
  expect(control(q.mood).value).toBe(false);
  expect(visible(s.addDrink)).toBe(false);
});

it('reveals a cleared drink name for correction even with the question off', async () => {
  const { api } = await openSection(s.questions, {
    ...location,
    drinkMenu: [{ id: 'tea', name: 'Tea', photoUrl: null }],
  });
  expect(visible(s.addDrink)).toBe(false);
  toggle(q.drinks, true);
  await press(q.drink + ': Tea');
  edit(s.drinkName, '   ');
  await press(t.settings.done);
  toggle(q.drinks, false);
  expect(visible(s.addDrink)).toBe(false);
  await press(s.save);
  expect(api.updateLocation).not.toHaveBeenCalled();
  expect(control(q.drinks).value).toBe(false);
  expect(visible(s.addDrink)).toBe(true);
  expect(alerts().flat().join('')).toContain(s.drinkNameError);
});

it('retains question settings after an incomplete save response and ignores a late double-tap retry', async () => {
  const { api, onRenamed } = await openSection(s.questions);
  toggle(q.drinks, true);
  expect(visible(s.addDrink)).toBe(true);
  toggle(q.note, true);
  const partial: Partial<Location> = { ...location, askDrink: true, version: 4 };
  delete partial.askNote;
  api.updateLocation.mockResolvedValueOnce(partial as Location);
  await press(s.save);
  expect(alerts()).toContain(t.error.network);
  expect(control(q.note).value).toBe(true);
  let finish!: (result: Location) => void;
  api.updateLocation.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const retry = control(s.save).onPress!;
  await act(async () => {
    retry();
    retry();
  });
  const request = ['org', 'loc', 3, { askDrink: true, askNote: true }];
  expect(api.updateLocation.mock.calls).toEqual([request, request]);
  for (const label of [q.note, q.mood, q.drinks]) expect(control(label).disabled).toBe(true);
  act(() => root.render(null));
  await act(async () =>
    finish({ ...location, name: 'Changed', askDrink: true, askNote: true, version: 4 }),
  );
  expect(onRenamed).not.toHaveBeenCalled();
});
