import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ComponentProps, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Linking, Text } from 'react-native';
import { ClientApi, type ClientAppointment } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { ReviewCard } from '../src/ReviewCard';
import { visitCardWords, visitStaffName } from '../src/screens/visitCardWords';
import { visitRows } from '../src/screens/visitRows';
import { UpcomingVisitCard } from '../src/screens/UpcomingVisitCard';
import { VisitQuickActions } from '../src/screens/VisitQuickActions';
import { VisitScreen, visitLabels } from '../src/screens/VisitScreen';
import { Button, Pressable } from '../src/ui';

jest.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  Linking: { openURL: jest.fn() },
  BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
  ScrollView: ({ children }: { children: ReactNode }) => children,
  View: ({ children }: { children: ReactNode }) => children,
  Text: jest.fn(() => null),
  StyleSheet: { create: (styles: unknown) => styles },
}));
jest.mock('../src/ui', () => ({
  Card: ({ children }: { children: ReactNode }) => children,
  Heading: () => null,
  Button: jest.fn(() => null),
  Pressable: jest.fn(() => null),
  colors: {},
}));
jest.mock('../src/ReviewCard', () => ({ ReviewCard: jest.fn(() => null) }));
jest.mock('../src/WishPhotosPicker', () => ({ VisitPhotos: () => null }));
jest.mock('../src/screens/VisitPayment', () => ({ VisitPayment: () => null }));
jest.mock('../src/screens/VisitProductsCard', () => ({ VisitProductsCard: () => null }));
jest.mock('../src/screens/ShippingCheckout', () => ({ ShippingCheckout: () => null }));
jest.mock('../src/screens/MoveProductsCard', () => ({ MoveProductsCard: () => null }));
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

const t = DICTIONARIES.en;
const words = visitCardWords.en;
const booked = {
  id: 'booked',
  status: 'confirmed',
  date: '2099-01-02',
  time: '11:00',
  start: '2099-01-02T10:00:00Z',
  end: '2099-01-02T11:00:00Z',
  timezone: 'Europe/Warsaw',
  changeableUntil: '2099-01-01T10:00:00Z',
  canChange: true,
  salon: {
    name: 'Studio',
    slug: 'studio',
    addressLine: 'Polna 1',
    city: 'Warsaw',
    postalCode: '00-001',
    phone: '+48123',
  },
  staff: { id: 'specialist', displayName: 'Anna' },
  service: { id: 'cut', name: 'Haircut', durationMinutes: 60, priceGrosze: 8000 },
  currency: 'PLN',
  coupons: [],
} as unknown as ClientAppointment;

function action(label: string) {
  return jest.mocked(Pressable).mock.calls.findLast(([p]) => p.accessibilityLabel === label)?.[0];
}
function lines() {
  return jest.mocked(Text).mock.calls.map(([p]) => p.children);
}
async function openVisit() {
  const rows = visitRows([{ ...booked, id: 'other' }, null, booked], 3);
  const selected = rows[1]!;
  expect(selected.startsDay).toBe(false);
  const api = new ClientApi('', { get: async () => null, set: async () => {} });
  const read = Promise.withResolvers<ClientAppointment>();
  const appointment = jest.spyOn(api, 'appointment').mockReturnValue(read.promise);
  const onChanged = jest.fn();
  const onBook = jest.fn();
  await act(async () =>
    root.render(
      createElement(VisitScreen, {
        api,
        t,
        locale: 'en',
        visit: selected.visit,
        onChanged,
        onBook,
        onBack: jest.fn(),
        onSessionEnded: jest.fn(),
      }),
    ),
  );
  expect(appointment).toHaveBeenCalledWith(booked.id);
  expect(action(t.visit.move)).toBeDefined();
  expect(action(t.visit.cancel)).toBeDefined();
  expect(action(words.calendar)).toBeDefined();
  async function refresh(changes: Partial<ClientAppointment>) {
    const fresh = { ...booked, canChange: false, ...changes };
    jest.mocked(Pressable).mockClear();
    jest.mocked(Text).mockClear();
    await act(async () => read.resolve(fresh));
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(onChanged).toHaveBeenCalledWith(fresh);
    expect(action(t.visit.move)).toBeUndefined();
    expect(action(t.visit.cancel)).toBeUndefined();
  }
  return { api, refresh, onBook };
}

it('discards the one calendar request from two taps when the salon cancels during opening', async () => {
  const { api, refresh } = await openVisit();
  const file = Promise.withResolvers<{ url: string }>();
  const calendar = jest.spyOn(api, 'calendarLink').mockReturnValue(file.promise);
  const button = action(words.calendar)!;
  await act(async () => {
    button.onPress!({} as never);
    button.onPress!({} as never);
  });
  expect(calendar).toHaveBeenCalledTimes(1);
  expect(calendar).toHaveBeenCalledWith(booked.id);
  expect(action(words.calendar)?.disabled).toBe(true);
  await refresh({ status: 'cancelled', canChange: true });
  expect(lines()).toContain(t.visits.status.cancelled);
  expect(action(words.calendar)).toBeUndefined();
  expect(action(t.visit.share)).toBeUndefined();
  await act(async () => file.resolve({ url: 'https://example.test/visit.ics' }));
  expect(Linking.openURL).not.toHaveBeenCalled();
  expect(ReviewCard).not.toHaveBeenCalled();
});

it('switches to review and rebooking when the refreshed visit has already ended', async () => {
  const { refresh, onBook } = await openVisit();
  const preset = { serviceId: 'cut', staffId: 'specialist' };
  await refresh({
    date: '2020-01-02',
    start: '2020-01-02T10:00:00Z',
    end: '2020-01-02T11:00:00Z',
    bookAgain: { slug: 'studio', ...preset },
  });
  expect(action(words.calendar)).toBeUndefined();
  expect(action(words.route)).toBeDefined();
  expect(jest.mocked(ReviewCard).mock.lastCall?.[0].visitId).toBe(booked.id);
  const again = jest.mocked(Button).mock.calls.find(([p]) => p.label === visitLabels.en.again);
  again![0].onPress();
  expect(onBook).toHaveBeenCalledWith('studio', 'Studio', preset);
});

it('replaces stale staff and contact details while keeping the service and calendar', async () => {
  const { refresh } = await openVisit();
  expect(action(words.call + ' +48123')).toBeDefined();
  await refresh({
    staff: { id: '', displayName: '  ' },
    salon: { ...booked.salon, addressLine: '', city: '', phone: null },
  });
  expect(lines()).toContain(
    ['Haircut', visitStaffName('', 'en'), '60 ' + t.visits.minutes].join(' · '),
  );
  expect(action(words.call + ' +48123')).toBeUndefined();
  expect(action(words.route)).toBeUndefined();
  expect(action(words.calendar)).toBeDefined();
});

// Exercise the card independently too: VisitScreen currently requires a staff object.
it('opens the selected visit calendar once even without a specialist or salon contacts', async () => {
  const api = new ClientApi('', { get: async () => null, set: async () => {} });
  const url = 'https://example.test/booked.ics';
  const calendar = jest.spyOn(api, 'calendarLink').mockResolvedValue({ url });
  const visit = {
    ...booked,
    staff: undefined,
    salon: undefined,
    canChange: false,
  } as unknown as ClientAppointment;
  const quickActions = createElement(VisitQuickActions, {
    api,
    t,
    locale: 'en',
    visit,
    calendar: true,
    disabled: false,
    onSessionEnded: jest.fn(),
  });
  await act(async () =>
    root.render(
      createElement(UpcomingVisitCard, {
        visit,
        t,
        locale: 'en',
        quickActions,
        changes: { busy: false } as ComponentProps<typeof UpcomingVisitCard>['changes'],
      }),
    ),
  );
  expect(lines()).toContain('Haircut · 60 ' + t.visits.minutes);
  expect(action(words.route)).toBeUndefined();
  const button = action(words.calendar)!;
  await act(async () => {
    button.onPress!({} as never);
    button.onPress!({} as never);
  });
  expect(calendar).toHaveBeenCalledTimes(1);
  expect(calendar).toHaveBeenCalledWith(visit.id);
  expect(Linking.openURL).toHaveBeenCalledTimes(1);
  expect(Linking.openURL).toHaveBeenCalledWith(url);
});
