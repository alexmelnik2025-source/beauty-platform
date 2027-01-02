import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ClientApi, type ClientPerson, type PublicLocation, type Slot } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { BookingScreen } from '../src/screens/BookingScreen';
import { StepFooter, StepHeader } from '../src/screens/booking/BookingStepLayout';
import { SummaryRows } from '../src/screens/booking/SummaryRows';
import { HeldVisit } from '../src/screens/booking/HeldVisit';
import { PromoCard } from '../src/screens/booking/PromoCode';
import { VisitBonus } from '../src/screens/booking/VisitBonus';
import { BookingProductsCard } from '../src/screens/BookingProductsCard';
import { WishesPicker } from '../src/WishesPicker';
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
jest.mock('../src/screens/WaitlistPanel', () => ({ WaitlistPanel: () => null }));
jest.mock('../src/screens/BookingProductsCard', () => ({
  BookingProductsCard: jest.fn(() => null),
}));
jest.mock('../src/screens/booking/BookingDone', () => ({ BookingDone: () => null }));
jest.mock('../src/screens/booking/PromoCode', () => ({ PromoCard: jest.fn(() => null) }));
jest.mock('../src/screens/booking/VisitBonus', () => ({ VisitBonus: jest.fn(() => null) }));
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
  staff: [{ id: 'anna', displayName: 'Anna', serviceIds: ['cut'], prices: [], languages: [] }],
} as unknown as PublicLocation;
const person = { id: 'first', email: 'first@example.test', locale: 'pl' } as ClientPerson;

let root: ReturnType<typeof createRoot>;
let calls: { path: string; body?: Record<string, unknown> }[];
let taken: boolean;
let phone: string | null;
const last = <P>(component: (props: P) => unknown) =>
  jest.mocked(component as (props: never) => unknown).mock.calls.at(-1)?.[0] as P;
const shown = (component: unknown) => jest.mocked(component as () => unknown).mock.calls.length > 0;
const row = (key: string) => last(SummaryRows).rows.find((r) => r.key === key)!;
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
      return Response.json({
        ...slot,
        holdId: 'held',
        holdToken: 'test-hold',
        serviceName: 'Cut',
        staffId: 'anna',
        staffName: 'Anna',
        priceGrosze: 7200,
        listPriceGrosze: 9000,
        happyHourPercent: 20,
        currency: 'PLN',
        expiresAt: '2030-01-14T08:10:00Z',
        changeableUntil: '2030-01-14T10:30:00Z',
      });
    }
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
const later: Slot = { ...slot, time: '15:00', start: '2030-01-14T14:00:00Z' };

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2030-01-14T08:00:00Z') });
  jest.clearAllMocks();
  calls = [];
  taken = false;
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

/** The time picked, and nothing asked before the summary. */
async function toSummary() {
  await open();
  await act(async () => last(SlotList).pickTime(slot));
  expect(last(StepHeader).title).toBe(words.book.summary);
}

it('one screen: the visit, four rows and the button; nothing has to be opened', async () => {
  await toSummary();
  expect(last(HeldVisit)).toMatchObject({ details: expect.stringContaining('Anna') });
  expect(last(SummaryRows).rows.map((r) => r.key)).toEqual([
    'wishes',
    'products',
    'code',
    'contact',
  ]);
  expect(
    last(SummaryRows)
      .rows.slice(0, 3)
      .map((r) => r.value),
  ).toEqual(['Dodaj', 'Dodaj', 'Dodaj']);
  expect(row('contact').value).toMatch(/600 ?100 ?200/);
  expect(shown(WishesPicker)).toBe(false);
  expect(shown(BookingProductsCard)).toBe(false);
  expect(last(StepFooter)).toMatchObject({ label: words.book.reserve, oldPrice: '90' });
  await act(async () => last(StepFooter).onNext!());
  expect(sent('/confirm')).toHaveLength(1);
});

it('the rows say what was added, and it goes with the booking', async () => {
  await toSummary();
  await act(async () => row('wishes').onPress());
  await act(async () =>
    last(WishesPicker).onChange({ mood: 'quiet', drink: null, note: 'short sides' }),
  );
  await act(async () => last(StepFooter).onNext!());
  expect(row('wishes').value).toContain('short sides');

  await act(async () => row('products').onPress());
  const { items, change } = last(BookingProductsCard);
  await act(async () => change(items!.other[0]!, 1));
  expect(row('products')).toMatchObject({ value: '1 produkt', expanded: true });

  // The bonuses are known while their row is closed.
  await act(async () => last(VisitBonus).onAmount!(1500));
  expect(row('code')).toMatchObject({ expanded: false, value: expect.stringMatching(/15/) });
  await act(async () => last(VisitBonus).onSelect(1500, false));
  expect(row('code').value).toMatch(/^−15/);

  await act(async () => last(StepFooter).onNext!());
  expect(sent('/confirm')[0]!.body).toMatchObject({
    wishes: { note: 'short sides' },
    products: [{ productId: 'wax', quantity: 1 }],
    bonusGrosze: 1500,
  });
});

it('a code typed but not applied opens its row instead of booking without it', async () => {
  await toSummary();
  await act(async () => last(PromoCard).promo.change('LATO'));
  await act(async () => last(StepFooter).onNext!());
  expect(sent('/confirm')).toHaveLength(0);
  expect(row('code').expanded).toBe(true);
});

it('back from the summary leads to the times, from the wishes to the summary', async () => {
  await toSummary();
  await act(async () => row('wishes').onPress());
  await act(async () => last(StepHeader).onBack());
  expect(last(StepHeader).title).toBe(words.book.summary);
  await act(async () => last(StepHeader).onBack());
  expect(last(StepHeader).title).toBe(words.book.pickTime);
  expect(back).not.toHaveBeenCalled();
});
