import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, createElement as h, useLayoutEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import {
  type ClientAppointment,
  ClientApi,
  type BookingConfirmed,
  type PublicLocation,
} from '../src/api';
import { Linking, StyleSheet } from 'react-native';
import { DICTIONARIES } from '../src/i18n';
import { BookingDone } from '../src/screens/booking/BookingDone';
import { bookingDoneWords } from '../src/screens/booking/bookingDoneWords';

type Control = {
  children?: ReactNode;
  accessibilityLabel?: string;
  disabled?: boolean;
  onPress?: () => void;
  style?: unknown;
};
const controls = new Set<Control>();
function mockControl(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  });
  return props.onPress ? props.children : null;
}
jest.mock('react-native', () => {
  const children = ({ children }: { children: ReactNode }) => children;
  return {
    Linking: { openURL: jest.fn() },
    View: children,
    ActivityIndicator: () => null,
    ScrollView: children,
    Modal: children,
    KeyboardAvoidingView: children,
    Text: mockControl,
    Pressable: mockControl,
    TextInput: mockControl,
    Platform: { OS: 'android', select: (options: { default: unknown }) => options.default },
    BackHandler: { addEventListener: () => ({ remove: () => {} }) },
    StyleSheet: {
      create: (s: unknown) => s,
      flatten: (s: unknown) => (Array.isArray(s) ? Object.assign({}, ...s) : s),
    },
  };
});
jest.mock('../src/screens/booking/BookedProducts', () => ({ BookedProducts: () => null }));
jest.mock('../src/screens/useLargeText', () => ({ useLargeText: () => true }));
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: {} });
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as Element,
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});
const labels = () =>
  [...controls]
    .filter((p) => !p.onPress)
    .map(({ children }) => (Array.isArray(children) ? children.join('') : children));
const button = (label: string) =>
  [...controls].find((p) => p.onPress && p.accessibilityLabel === label);
const visit = {
  id: 'visit',
  status: 'confirmed',
  canChange: true,
  date: '2030-05-01',
  time: '12:00',
  currency: 'PLN',
  service: { name: 'Cut', priceGrosze: 10000 },
  staff: { displayName: 'Anna' },
};
const t = DICTIONARIES.ru;
const response = { appointment: visit, manageToken: 'token' };
async function open(booked: unknown, locale: keyof typeof bookingDoneWords = 'ru') {
  const api = new ClientApi('', { get: async () => null, set: async () => {} });
  const onVisits = jest.fn();
  await act(async () =>
    root.render(
      h(BookingDone, {
        api,
        locale,
        t: DICTIONARIES[locale],
        salon: { name: 'Studio', addressLine: 'A', city: 'Warsaw' } as PublicLocation,
        booked: booked as BookingConfirmed,
        products: { chosen: [], result: null, nameOf: () => undefined },
        onChanged: jest.fn(),
        onSessionEnded: jest.fn(),
        onClose: jest.fn(),
        onVisits,
      }),
    ),
  );
  return onVisits;
}

describe('BookingDone', () => {
  it.each([null, {}, { appointment: visit }, { ...response, appointment: {} }])(
    'keeps navigation available without a usable booking (%j)',
    async (data) => {
      const visits = await open(data);
      expect(labels()).toContain(t.error.generic);
      expect(button(t.visit.addToCalendar)).toBeUndefined();
      expect(button(t.salon.closePhoto)).toBeDefined();
      button(t.book.toVisits)!.onPress!();
      expect(visits).toHaveBeenCalledTimes(1);
    },
  );
  it.each(['id', 'status', 'service', 'staff'])('keeps the time without %s', async (field) => {
    await open({ ...response, appointment: { ...visit, [field]: null } });
    expect(labels()).toContain(t.error.generic);
    expect(labels()).not.toContain(t.book.doneTitle);
    expect(labels().join(' ')).toContain(visit.time);
    expect(button(t.visit.share)).toBeUndefined();
    expect(button(t.visit.move)).toBeUndefined();
  });
  it.each([
    'pl',
    'en',
    'uk',
    'ru',
    'tr',
    'sq',
    'lt',
    'de',
    'fr',
    'es',
    'it',
    'pt',
    'lv',
    'et',
    'cs',
    'sk',
    'nl',
    'ro',
    'bg',
    'hr',
    'sl',
    'da',
    'sv',
    'fi',
    'el',
    'hu',
  ] as const)('allows enlarged text and labels actions in %s', async (locale) => {
    await open(response, locale);
    const words = DICTIONARIES[locale];
    expect(labels()).toContain(words.book.doneTitle);
    expect(button(words.visit.share)).toBeDefined();
    expect(labels()).toContain(bookingDoneWords[locale].share);
    expect(button(words.visit.cancel)).toBeDefined();
    const details = [...controls].find(
      (p) => Array.isArray(p.children) && p.children.join('').includes('Cut'),
    );
    expect(details).toBeDefined();
    expect(StyleSheet.flatten(details!.style as object)).not.toHaveProperty('lineHeight', 21);
  });
  it('does not replace the visit with an incomplete cancellation response', async () => {
    jest.spyOn(ClientApi.prototype, 'signedIn', 'get').mockReturnValue(true);
    const cancel = jest
      .spyOn(ClientApi.prototype, 'cancel')
      .mockResolvedValue({ status: 'cancelled' } as ClientAppointment);
    jest.spyOn(ClientApi.prototype, 'appointment').mockResolvedValue(visit as ClientAppointment);
    await open(response);
    await act(async () => button(t.visit.cancel)!.onPress!());
    await act(async () => button(t.visit.cancelYes)!.onPress!());
    expect(cancel).toHaveBeenCalledTimes(1);
    // The visit helper treats an incomplete answer as a lost one and offers a retry.
    expect(labels()).toContain(t.error.network);
    expect(labels()).toContain(t.book.doneTitle);
    expect(labels().join(' ')).toContain(visit.time);
  });

  it('opens the calendar once and ignores a late result for another booking', async () => {
    const pending = Promise.withResolvers<void>();
    const launch = jest.mocked(Linking.openURL).mockReturnValue(pending.promise);
    await open(response);
    const press = button(t.visit.addToCalendar)!.onPress!;
    await act(async () => {
      press();
      press();
    });
    expect(launch).toHaveBeenCalledTimes(1);
    await open({ appointment: { ...visit, id: 'next' }, manageToken: 'next' });
    await act(async () => pending.resolve());
    expect(labels()).not.toContain(t.visit.calendarAdded);
  });
});
