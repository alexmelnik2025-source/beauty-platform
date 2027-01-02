import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ClientApi, type ClientPerson, type PublicLocation, type Slot } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { BookingScreen } from '../src/screens/BookingScreen';
import { StepFooter, StepHeader } from '../src/screens/booking/BookingStepLayout';
import { QuickPayment, QuickVisit } from '../src/screens/booking/QuickSummary';
import { rebookWords } from '../src/screens/rebookWords';
import { WishesRow } from '../src/screens/VisitWishes';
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
jest.mock('../src/screens/BookingProductsCard', () => ({ BookingProductsCard: () => null }));
jest.mock('../src/screens/booking/BookingDone', () => ({ BookingDone: () => null }));
jest.mock('../src/screens/booking/PromoCode', () => ({ PromoCard: () => null }));
jest.mock('../src/screens/booking/VisitBonus', () => ({ VisitBonus: jest.fn(() => null) }));
jest.mock('../src/screens/booking/SlotList', () => ({ SlotList: jest.fn(() => null) }));
jest.mock('../src/screens/booking/BookingStepLayout', () => ({
  StepHeader: jest.fn(() => null),
  StepFooter: jest.fn(() => null),
}));
jest.mock('../src/screens/booking/QuickSummary', () => ({
  QuickVisit: jest.fn(() => null),
  QuickPayment: jest.fn(() => null),
}));
jest.mock('../src/screens/VisitWishes', () => ({ WishesRow: jest.fn(() => null) }));
jest.mock('../src/clientMarket', () => ({ useSalonMarket: () => ({ ready: false }) }));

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
  loyaltyEnabled: false,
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

const wishes = { mood: 'quiet', drink: null, note: 'short sides' } as const;
let root: ReturnType<typeof createRoot>;
let calls: { path: string; body?: Record<string, unknown> }[];
let taken: boolean;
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
      });
    }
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
        preset: { serviceId: 'cut', staffId: 'anna', at: slot, wishes, ...preset },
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

it('opens on the summary with the time held, and books only on the button', async () => {
  await open();
  expect(sent('/holds')).toHaveLength(1);
  expect(sent('/holds')[0]!.body).toMatchObject({ staffId: 'anna', start: slot.start });
  expect(last(StepHeader)).toMatchObject({
    title: words.book.summary,
    progress: words.book.progress.replace('{n}', '1').replace('{total}', '1'),
  });
  expect(last(QuickVisit).when).toContain('13:30');
  // The happy-hour price, with the ordinary one beside it.
  expect(last(QuickPayment).price).toMatch(/^72/);
  expect(last(QuickPayment).oldPrice).toMatch(/^90/);
  expect(last(QuickPayment).discount).toBe('−20%');
  expect(last(WishesRow).summary).toBe(rebookWords.pl.lastTime);
  expect(last(WishesRow).details).toContain('short sides');
  expect(sent('/confirm')).toHaveLength(0);

  await act(async () => last(StepFooter).onNext!());
  expect(sent('/confirm')).toHaveLength(1);
  expect(sent('/confirm')[0]!.body).toMatchObject({
    wishes: { mood: 'quiet', note: 'short sides' },
  });
});

it('a time taken meanwhile leads to the other times, and from there back to the summary', async () => {
  taken = true;
  await open();
  expect(shown(QuickVisit)).toBe(false);
  expect(last(StepHeader).title).toBe(words.book.pickTime);
  expect(last(StepHeader).progress).toBeFalsy();
  await act(async () => last(SlotList).pickTime(later));
  expect(last(StepHeader).title).toBe(words.book.summary);
  expect(shown(QuickVisit)).toBe(true);
  expect(sent('/confirm')).toHaveLength(0);
});

it('"Back" from another time keeps the held one; from the summary it leaves', async () => {
  await open();
  await act(async () => last(QuickVisit).onMove());
  expect(last(StepHeader).title).toBe(words.book.pickTime);
  await act(async () => last(StepHeader).onBack());
  expect(last(StepHeader).title).toBe(words.book.summary);
  await act(async () => last(WishesRow).onPress!());
  await act(async () => last(StepHeader).onBack());
  expect(back).not.toHaveBeenCalled();
  await act(async () => last(StepHeader).onBack());
  expect(back).toHaveBeenCalledTimes(1);
});

it('asks for a missing phone before the summary', async () => {
  phone = null;
  await open();
  expect(last(StepHeader).title).toBe(words.book.yourVisit);
  expect(shown(QuickVisit)).toBe(false);
});

it('a signed-out person goes the ordinary way: nothing is held for them', async () => {
  await open(false);
  expect(sent('/holds')).toHaveLength(0);
  expect(shown(QuickVisit)).toBe(false);
});

it('a time from the search is held for a signed-out person too, before their details', async () => {
  await open(false, { holdForGuest: true });
  expect(sent('/holds')).toHaveLength(1);
  expect(shown(QuickVisit)).toBe(false);
  expect(sent('/confirm')).toHaveLength(0);
});
