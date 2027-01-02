import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ClientApi, type ClientPerson, type PublicLocation, type Slot } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { BookingScreen } from '../src/screens/BookingScreen';
import { StepFooter, StepHeader } from '../src/screens/booking/BookingStepLayout';
import { BookingDone } from '../src/screens/booking/BookingDone';
import { GuestCode } from '../src/screens/booking/GuestCode';
import { guestWords } from '../src/screens/booking/guestWords';
import { HeldVisit } from '../src/screens/booking/HeldVisit';
import { FieldInput } from '../src/ui';
import { endBookingAttempt } from '../src/bookingFunnel';
import { WishesPicker } from '../src/WishesPicker';
import { SummaryRows } from '../src/screens/booking/SummaryRows';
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
  FieldInput: jest.fn(() => null),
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
jest.mock('../src/screens/booking/BookingDone', () => ({ BookingDone: jest.fn(() => null) }));
jest.mock('../src/screens/booking/PromoCode', () => ({ PromoCard: () => null }));
jest.mock('../src/screens/booking/VisitBonus', () => ({ VisitBonus: jest.fn(() => null) }));
jest.mock('../src/screens/booking/SummaryRows', () => ({ SummaryRows: jest.fn(() => null) }));
jest.mock('../src/screens/booking/SlotList', () => ({ SlotList: jest.fn(() => null) }));
jest.mock('../src/screens/booking/BookingStepLayout', () => ({
  StepHeader: jest.fn(() => null),
  StepFooter: jest.fn(() => null),
}));
jest.mock('../src/screens/booking/GuestCode', () => ({
  GuestCode: jest.fn(() => null),
  RESEND_MS: 30_000,
}));
jest.mock('../src/screens/booking/HeldVisit', () => ({
  HeldVisit: jest.fn(() => null),
  HoldCountdown: () => null,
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
const person = { id: 'new', email: 'ada@example.test', locale: 'pl' } as ClientPerson;

let root: ReturnType<typeof createRoot>;
let calls: { path: string; query: URLSearchParams; body?: Record<string, unknown> }[];
/** What the server answers to the next confirmations. */
let answers: (() => Response)[];
const refused = (status: number, code: string) => () =>
  Response.json({ error: { code } }, { status });
const session = { token: 'session', expiresAt: '2030-04-14T08:00:00Z', person };
const booked =
  (extra = {}) =>
  () =>
    Response.json({ appointment: { id: 'visit' }, manageToken: 'm', ...extra });
let horizon: number | undefined;
let busyDays: number;
const signedIn = jest.fn();
const last = <P>(component: (props: P) => unknown) =>
  jest.mocked(component as (props: never) => unknown).mock.calls.at(-1)?.[0] as P;
const shown = (component: unknown) => jest.mocked(component as () => unknown).mock.calls.length > 0;
const row = (key: string) => last(SummaryRows).rows.find((r) => r.key === key)!;
const sent = (end: string) => calls.filter((call) => call.path.endsWith(end));
const words = DICTIONARIES.pl;

function input(label: string) {
  return jest
    .mocked(FieldInput)
    .mock.calls.map(([props]) => props)
    .findLast((props) => props.accessibilityLabel === label)!;
}
const type = (label: string, value: string) => act(async () => input(label).onChangeText!(value));
const next = () => act(async () => last(StepFooter).onNext!());
const code = (value: string) => act(async () => last(GuestCode).onCode(value));

async function open() {
  const answer = async (input: unknown, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input), 'https://api.test');
    const path = url.pathname;
    calls.push({
      path,
      query: url.searchParams,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    if (path.endsWith('/availability')) {
      const free = new Date(Date.parse('2030-01-14') + busyDays * 86_400_000)
        .toISOString()
        .slice(0, 10);
      const inside = url.searchParams.get('from')! <= free && free <= url.searchParams.get('to')!;
      return Response.json({ slots: inside ? [{ ...slot, date: free }] : [], durationMinutes: 30 });
    }
    if (path.endsWith('/holds'))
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
    if (path.endsWith('/code')) return Response.json({ codeExpiresAt: '2030-01-14T08:10:00Z' });
    if (path.endsWith('/confirm')) return answers.shift()!();
    return new Response(null, { status: 204 });
  };
  globalThis.fetch = answer as typeof fetch;
  const api = new ClientApi(
    'https://api.test',
    { get: async () => null, set: async () => {} },
    answer as typeof fetch,
  );
  await api.restore();
  await act(async () =>
    root.render(
      createElement(BookingScreen, {
        api,
        t: words,
        locale: 'pl',
        salon: { ...salon, bookingHorizonDays: horizon } as PublicLocation,
        preset: { serviceId: 'cut', staffId: 'anna' },
        onSignedIn: signedIn,
        onSessionEnded: () => {},
        onBack: back,
        onFinished: () => {},
        onChanged: () => {},
      }),
    ),
  );
}
/** To the code: the time is chosen and the details are typed. */
async function toCode() {
  await open();
  await act(async () => last(SlotList).pickTime(slot));
  await type(words.book.name, 'Ada Nowak');
  await type(words.book.phone, '600 100 200');
  await type(words.book.email, 'ada@example.test');
  await next();
}
const originalFetch = globalThis.fetch;
const back = jest.fn();

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2030-01-14T08:00:00Z') });
  jest.clearAllMocks();
  calls = [];
  answers = [];
  horizon = undefined;
  busyDays = 0;
  endBookingAttempt();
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
  globalThis.fetch = originalFetch;
  jest.useRealTimers();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

it('the time first, then the details, then the code books the visit and signs in', async () => {
  await open();
  expect(last(StepHeader).title).toBe(words.book.pickTime);
  await act(async () => last(SlotList).pickTime(slot));
  expect(last(StepHeader)).toMatchObject({ title: guestWords.pl.lastStep, progress: undefined });
  expect(last(HeldVisit).when).toContain('13:30');
  expect(last(StepFooter)).toMatchObject({ label: words.book.sendCode, oldPrice: '90' });
  // Nothing is sent while a field is wrong, and the field says so.
  await type(words.book.name, 'Ada Nowak');
  await type(words.book.phone, '600 100 200');
  await type(words.book.email, 'ada@');
  await next();
  expect(input(words.book.email).error).toBe(words.book.badEmail);
  expect(sent('/code')).toHaveLength(0);
  await type(words.book.email, 'ada@example.test');
  await next();
  expect(sent('/code')).toHaveLength(1);
  expect(last(StepHeader).title).toBe(guestWords.pl.enterCode);
  expect(last(GuestCode).email).toBe('ada@example.test');

  answers = [booked({ session })];
  await code('12345');
  expect(sent('/confirm')).toHaveLength(0);
  await code('123456');
  expect(sent('/confirm')).toHaveLength(1);
  expect(sent('/confirm')[0]!.path).toContain('/public/');
  expect(last(BookingDone)).toMatchObject({ signedIn: true, booked: { manageToken: 'm' } });
  expect(signedIn).toHaveBeenCalledWith(person);
});

it('a wrong code stays at its field, and the next six digits are sent again', async () => {
  await toCode();
  answers = [refused(400, 'INVALID_CODE'), booked({ session })];
  await code('111111');
  expect(last(GuestCode).error).toBe(words.signIn.badCode);
  expect(shown(BookingDone)).toBe(false);
  await code('11111');
  expect(last(GuestCode).error).toBeUndefined();
  await code('123456');
  expect(sent('/confirm').map((c) => c.body!.code)).toEqual(['111111', '123456']);
  expect(shown(BookingDone)).toBe(true);
});

it('an expired code offers a new one at once', async () => {
  await toCode();
  expect(last(GuestCode).resendAt).toBe(Date.now() + 30_000);
  answers = [refused(410, 'CODE_EXPIRED')];
  await code('111111');
  expect(last(GuestCode)).toMatchObject({ error: words.signIn.newCodeNeeded, resendAt: 0 });
  await act(async () => last(GuestCode).onResend());
  expect(sent('/code')).toHaveLength(2);
  expect(last(GuestCode)).toMatchObject({ code: '', error: undefined });
});

it('back to the same details and on again sends no second code; other details do', async () => {
  await toCode();
  await act(async () => last(StepHeader).onBack());
  expect(last(StepHeader).title).toBe(guestWords.pl.lastStep);
  await next();
  expect(last(StepHeader).title).toBe(guestWords.pl.enterCode);
  expect(sent('/code')).toHaveLength(1);
  await act(async () => last(StepHeader).onBack());
  await type(words.book.email, 'other@example.test');
  await next();
  expect(sent('/code')).toHaveLength(2);
  expect(last(GuestCode).email).toBe('other@example.test');
});

it('unpaid visits: the notice is accepted with the same code', async () => {
  await toCode();
  answers = [refused(403, 'BOOKING_PAY_FIRST'), booked({ session })];
  await code('123456');
  expect(last(StepFooter).label).toBe(words.book.acceptPayNotice);
  await next();
  expect(sent('/confirm')[1]!.body).toMatchObject({ code: '123456', payNoticeAccepted: true });
  expect(shown(BookingDone)).toBe(true);
});

it('booked without a session: the visit is shown and the ordinary sign-in is offered', async () => {
  await toCode();
  answers = [booked()];
  await code('123456');
  expect(last(BookingDone)).toMatchObject({ signedIn: false });
  expect(signedIn).not.toHaveBeenCalled();
});

it('the wishes are a row of the details and go with the code', async () => {
  await open();
  await act(async () => last(SlotList).pickTime(slot));
  await act(async () => row('wishes').onPress());
  await act(async () =>
    last(WishesPicker).onChange({ mood: 'quiet', drink: null, note: 'short sides' }),
  );
  await next();
  expect(last(StepHeader).title).toBe(guestWords.pl.lastStep);
  expect(row('wishes').value).toContain('short sides');
  await type(words.book.name, 'Ada Nowak');
  await type(words.book.phone, '600 100 200');
  await type(words.book.email, 'ada@example.test');
  await next();
  answers = [booked({ session })];
  await code('123456');
  expect(sent('/confirm')[0]!.body).toMatchObject({
    wishes: { mood: 'quiet', note: 'short sides' },
  });
});

const ranges = () =>
  sent('/availability').map((c) => `${c.query.get('from')} ${c.query.get('to')}`);

it('asks for the first three weeks, and no day after the last open one', async () => {
  horizon = 10;
  await open();
  expect(ranges()).toEqual(['2030-01-14 2030-01-24']);
});

it('with nothing free it looks on, 31 days at a time, up to the last open day', async () => {
  horizon = 90;
  busyDays = 90;
  await open();
  expect(ranges()).toEqual([
    '2030-01-14 2030-02-03',
    '2030-02-04 2030-03-06',
    '2030-03-07 2030-04-06',
    '2030-04-07 2030-04-14',
  ]);
  expect(last(SlotList).slots).toHaveLength(1);
  const steps = sent('/booking-events').map((c) => c.body!.step);
  expect(steps).toEqual(['started', 'times_shown']);
});

it('the funnel: one random number per attempt, no times is said once', async () => {
  horizon = 30;
  busyDays = 99;
  await open();
  const events = sent('/booking-events').map((c) => c.body!);
  expect(events.map((e) => e.step)).toEqual(['started', 'no_times']);
  expect(events[0]!.attemptId).toBe(events[1]!.attemptId);
  expect(Object.keys(events[0]!).sort()).toEqual(['attemptId', 'source', 'step']);
});
