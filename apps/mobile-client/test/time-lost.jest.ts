import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ClientApi, type ClientPerson, type PublicLocation, type Slot } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { BookingScreen, lostWindow } from '../src/screens/BookingScreen';
import { StepHeader } from '../src/screens/booking/BookingStepLayout';
import { LostTime } from '../src/screens/booking/LostTime';
import { lostWords } from '../src/screens/booking/lostWords';
import { SlotList } from '../src/screens/booking/SlotList';

jest.mock('react-native', () => {
  const children = ({ children }: { children?: ReactNode }) => children ?? null;
  return {
    ...jest.requireActual<object>('react-native-web'),
    Platform: { OS: 'ios' },
    useWindowDimensions: () => ({ width: 390, fontScale: 1 }),
    BackHandler: { addEventListener: () => ({ remove: () => {} }) },
    AccessibilityInfo: { announceForAccessibility: () => {} },
    View: children,
    ScrollView: children,
    Text: () => null,
  };
});
jest.mock('../src/storage', () => ({
  tokenStore: { get: async () => null, set: async () => {} },
  bookingRulesStore: { accepted: async () => true, remember: async () => {} },
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Button: jest.fn(() => null),
  Chip: () => null,
  Pressable: () => null,
  FieldInput: () => null,
  Card: ({ children }: { children?: ReactNode }) => children ?? null,
  ErrorText: () => null,
}));
jest.mock('../src/screens/SignInScreen', () => ({ SignInForm: jest.fn(() => null) }));
jest.mock('../src/WishesPicker', () => ({ WishesPicker: jest.fn(() => null) }));
jest.mock('../src/WishPhotosPicker', () => ({ WishPhotosPicker: () => null }));
jest.mock('../src/SalonPhotos', () => ({}));
jest.mock('../src/screens/ServiceCard', () => ({ ServiceCard: () => null }));
jest.mock('../src/screens/WaitlistPanel', () => ({ WaitlistPanel: jest.fn(() => null) }));
jest.mock('../src/screens/BookingProductsCard', () => ({
  BookingProductsCard: jest.fn(() => null),
}));
jest.mock('../src/screens/booking/BookingDone', () => ({ BookingDone: () => null }));
jest.mock('../src/screens/booking/PromoCode', () => ({ PromoCard: jest.fn(() => null) }));
jest.mock('../src/screens/booking/VisitBonus', () => ({ VisitBonus: jest.fn(() => null) }));
jest.mock('../src/screens/booking/LostTime', () => ({ LostTime: jest.fn(() => null) }));
jest.mock('../src/screens/booking/SlotList', () => ({ SlotList: jest.fn(() => null) }));
jest.mock('../src/screens/booking/BookingStepLayout', () => ({
  StepHeader: jest.fn(() => null),
  StepFooter: jest.fn(() => null),
}));
jest.mock('../src/screens/booking/SummaryRows', () => ({ SummaryRows: jest.fn(() => null) }));
jest.mock('../src/screens/booking/HeldVisit', () => ({
  HeldVisit: jest.fn(() => null),
  HoldCountdown: () => null,
}));
jest.mock('../src/clientMarket', () => ({ useSalonMarket: () => ({ ready: true }) }));

const slot: Slot = {
  date: '2030-01-14',
  time: '13:30',
  start: '2030-01-14T12:30:00Z',
  staffIds: ['anna'],
  discountPercent: null,
};
const salon = {
  slug: 'iris',
  name: 'Iris',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  loyaltyEnabled: true,
  categories: [],
  wishQuestions: { mood: true, note: true, drinks: [] },
  services: [
    {
      id: 'cut',
      name: 'Cut',
      durationMinutes: 30,
      priceFromGrosze: 9000,
      priceToGrosze: 9000,
      wishPhotos: true,
    },
  ],
  staff: [
    { id: 'anna', displayName: 'Anna', serviceIds: ['cut'], prices: [], languages: [] },
    { id: 'jan', displayName: 'Jan', serviceIds: ['cut'], prices: [], languages: [] },
  ],
} as unknown as PublicLocation;
const person = { id: 'first', email: 'first@example.test', locale: 'pl' } as ClientPerson;

let root: ReturnType<typeof createRoot>;
let calls: { path: string; body?: Record<string, unknown> }[];
let taken: boolean;
let others: () => Response;
let phone: string | null;
const last = <P>(component: (props: P) => unknown) =>
  jest.mocked(component as (props: never) => unknown).mock.calls.at(-1)?.[0] as P;
const shown = (component: unknown) => jest.mocked(component as () => unknown).mock.calls.length > 0;
const sent = (end: string) => calls.filter((call) => call.path.endsWith(end));
const words = DICTIONARIES.pl;

async function open(signedIn = true, preset: object = {}) {
  const answer = async (input: unknown, init?: RequestInit): Promise<Response> => {
    const path = new URL(String(input), 'https://api.test').pathname;
    calls.push({ path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (path.endsWith('/me/contact')) return Response.json({ name: 'Ada', phone });
    if (path.endsWith('/availability'))
      return Response.json({ slots: [later], durationMinutes: 30 });
    if (path.endsWith('/holds')) {
      if (taken) {
        taken = false;
        return Response.json({ error: { code: 'SLOT_TAKEN' } }, { status: 409 });
      }
      const wanted = JSON.parse(String(init!.body));
      return Response.json({
        ...slot,
        start: wanted.start,
        holdId: 'held',
        holdToken: 'test-hold',
        serviceName: 'Cut',
        staffId: wanted.staffId,
        staffName: 'Anna',
        priceGrosze: 7200,
        listPriceGrosze: 9000,
        happyHourPercent: 20,
        currency: 'PLN',
        expiresAt: '2030-01-14T08:10:00Z',
        changeableUntil: '2030-01-14T10:30:00Z',
      });
    }
    if (path.endsWith('/alternatives')) return others();
    if (path.endsWith('/products'))
      return Response.json({
        currency: 'PLN',
        fulfillment: ['pickup_at_salon'],
        products: [{ id: 'wax', name: 'Wax', priceGrosze: 3000, available: true, stock: 3 }],
      });
    if (path.endsWith('/appointments')) return Response.json({ items: [] });
    if (path.endsWith('/release')) return new Response(null, { status: 204 });
    if (path.endsWith('/confirm'))
      return Response.json({ appointment: { id: 'visit' }, manageToken: 'm' });
    if (path.endsWith('/me')) return Response.json(person);
    throw new Error(path);
  };
  const api = new ClientApi(
    'https://api.test',
    { get: async () => (signedIn ? 'first' : null), set: async () => {} },
    answer as typeof fetch,
  );
  await api.restore();
  await act(async () =>
    root.render(
      createElement(BookingScreen, {
        api,
        t: words,
        locale: 'pl',
        salon,
        preset: { serviceId: 'cut', staffId: 'anna', ...preset },
        person: signedIn ? person : undefined,
        onSignedIn: () => {},
        onSessionEnded: () => {},
        onBack: back,
        onFinished: () => {},
        onChanged: () => {},
      }),
    ),
  );
}
const back = jest.fn();
const found = {
  today: '2030-01-14',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  lost: { start: slot.start, date: slot.date, time: slot.time },
  stillFree: false,
  nearest: [
    {
      start: '2030-01-14T14:00:00Z',
      date: slot.date,
      time: '15:00',
      priceGrosze: 9000,
      discountPercent: null,
      staffId: 'anna',
      staffName: 'Anna',
      durationMinutes: 30,
    },
  ],
  sameHour: [
    {
      staffId: 'jan',
      name: 'Jan',
      times: [{ start: slot.start, date: slot.date, time: slot.time, priceGrosze: 8000 }],
    },
  ],
};
const later: Slot = { ...slot, time: '15:00', start: '2030-01-14T14:00:00Z' };

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2030-01-14T08:00:00Z') });
  jest.clearAllMocks();
  calls = [];
  taken = false;
  others = () => Response.json(found);
  phone = '+48600100200';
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
  jest.useRealTimers();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const pick = () => act(async () => last(SlotList).pickTime(slot));

it('a taken time opens the nearest ones and the others; nothing is held until a tap', async () => {
  taken = true;
  await open();
  await pick();
  expect(last(StepHeader).title).toBe(lostWords.pl.title);
  expect(sent('/alternatives')[0]!.body).toEqual({
    serviceId: 'cut',
    staffId: 'anna',
    start: slot.start,
  });
  expect(last(LostTime)).toMatchObject({ found, staff: { id: 'anna', name: 'Anna' } });
  expect(sent('/holds')).toHaveLength(1);
  // The same hour with the other specialist.
  await act(async () => last(LostTime).onPick({ ...found.sameHour[0]!.times[0]!, staffId: 'jan' }));
  expect(sent('/holds')[1]!.body).toMatchObject({ staffId: 'jan', start: slot.start });
  expect(last(StepHeader).title).toBe(words.book.summary);
  expect(sent('/confirm')).toHaveLength(0);
});

it('"all times" and "back" lead to the day of the lost time', async () => {
  taken = true;
  await open();
  await pick();
  await act(async () => last(LostTime).onAll());
  expect(last(StepHeader).title).toBe(words.book.pickTime);
});

it('without an answer about the others the ordinary times are shown with the reason', async () => {
  taken = true;
  others = () => Response.json({}, { status: 503 });
  await open();
  await pick();
  expect(shown(LostTime)).toBe(false);
  expect(last(StepHeader).title).toBe(words.book.pickTime);
});

it('a held time that ran out: the others only when somebody took it', async () => {
  others = () => Response.json({ ...found, stillFree: true });
  await open();
  await pick();
  await act(async () => jest.advanceTimersByTime(10 * 60_000 + 1));
  expect(last(StepHeader).title).toBe(words.book.pickTime);
  expect(shown(LostTime)).toBe(false);
  expect(sent('/alternatives')[0]!.body).toMatchObject({ holdToken: 'test-hold' });
});

it('a held time that ran out and was taken shows the others', async () => {
  await open();
  await pick();
  await act(async () => jest.advanceTimersByTime(10 * 60_000 + 1));
  expect(last(StepHeader).title).toBe(lostWords.pl.title);
});

it('the waiting list asks for exactly the lost time, within its day', () => {
  expect(lostWindow('17:15', 60)).toEqual({ from: '17:15', to: '18:15' });
  expect(lostWindow('09:00', 15)).toEqual({ from: '09:00', to: '09:30' });
  expect(lostWindow('23:40', 60)).toEqual({ from: '23:40', to: '23:59' });
});
