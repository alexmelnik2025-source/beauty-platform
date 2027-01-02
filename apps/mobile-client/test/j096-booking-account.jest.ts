import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ClientApi, type ClientPerson, type PublicLocation, type Slot } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { BookingScreen } from '../src/screens/BookingScreen';
import { Button } from '../src/ui';
import { SignInForm } from '../src/screens/SignInScreen';
import { WishesPicker } from '../src/WishesPicker';
import { VisitBonus } from '../src/screens/booking/VisitBonus';
import { StepFooter } from '../src/screens/booking/BookingStepLayout';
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
jest.mock('../src/screens/booking/SummaryRows', () => ({ SummaryRows: jest.fn(() => null) }));
jest.mock('../src/screens/booking/SlotList', () => ({ SlotList: jest.fn(() => null) }));
jest.mock('../src/screens/booking/BookingStepLayout', () => ({
  StepHeader: () => null,
  StepFooter: jest.fn(() => null),
}));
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
const person = (id: string) => ({ id, email: id + '@example.test', locale: 'pl' }) as ClientPerson;

let root: ReturnType<typeof createRoot>;
let confirmations: { owner: string; body: Record<string, unknown> }[];
let released: string[];
let ended = false;
const originalFetch = globalThis.fetch;

function Host({ api }: { api: ClientApi }) {
  const [current, setCurrent] = useState<ClientPerson | undefined>(person('first'));
  return createElement(BookingScreen, {
    api,
    t: DICTIONARIES.pl,
    locale: 'pl',
    salon,
    preset: { serviceId: 'cut', staffId: 'anna' },
    person: current,
    onSignedIn: setCurrent,
    onSessionEnded: () => setCurrent(undefined),
    onBack: () => {},
    onFinished: () => {},
    onChanged: () => {},
  });
}
const last = <P>(component: (props: P) => unknown) =>
  jest.mocked(component as (props: never) => unknown).mock.calls.at(-1)?.[0] as P;

const row = (key: string) => last(SummaryRows).rows.find((r) => r.key === key)!;

beforeEach(async () => {
  jest.useFakeTimers({ now: new Date('2030-01-14T08:00:00Z') });
  jest.clearAllMocks();
  confirmations = [];
  released = [];
  ended = false;
  let token = 'first';
  const answer = async (input: unknown, init?: RequestInit): Promise<Response> => {
    const path = new URL(String(input), 'https://api.test').pathname;
    if (path.endsWith('/verify')) {
      token = 'next';
      return Response.json({ token, person: person('next') });
    }
    if (path.endsWith('/me/contact')) return Response.json({ name: 'Ada', phone: '+48600100200' });
    if (path.endsWith('/availability'))
      return Response.json({ slots: [slot], durationMinutes: 30 });
    if (path.endsWith('/holds'))
      return Response.json({
        ...slot,
        holdId: 'held',
        holdToken: 'test-hold',
        staffId: 'anna',
        staffName: 'Anna',
        priceGrosze: 9000,
        currency: 'PLN',
        expiresAt: '2030-01-14T08:10:00Z',
      });
    if (init?.method === 'DELETE' || path.endsWith('/release')) {
      released.push(path);
      return new Response(null, { status: 204 });
    }
    if (path.endsWith('/holds/held/confirm')) {
      if (!ended) {
        ended = true;
        return Response.json({ error: { code: 'UNAUTHORIZED' } }, { status: 401 });
      }
      confirmations.push({ owner: token, body: JSON.parse(String(init?.body)) });
      return Response.json({ appointment: { id: 'visit' }, manageToken: 'm' });
    }
    if (path.endsWith('/me')) return Response.json(person(token));
    throw new Error(path);
  };
  globalThis.fetch = answer as typeof fetch;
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
  const api = new ClientApi(
    'https://api.test',
    { get: async () => 'first', set: async () => {} },
    answer,
  );
  await api.restore();
  await act(async () => root.render(createElement(Host, { api })));
  // Choose the time, write the wishes and spend bonuses. Then the session ends on confirming.
  await act(async () => last(SlotList).pickTime(slot));
  // Short summary: nothing is asked before it, the wishes are a row.
  expect(jest.mocked(WishesPicker)).not.toHaveBeenCalled();
  await act(async () => row('wishes').onPress());
  await act(async () =>
    last(WishesPicker).onChange({ mood: 'quiet', drink: null, note: 'private note' }),
  );
  await act(async () => last(StepFooter).onNext!());
  await act(async () => last(VisitBonus).onSelect(1500, false));
  await act(async () => last(StepFooter).onNext!());
  expect(ended).toBe(true);
  expect(jest.mocked(SignInForm)).toHaveBeenCalled();
});
afterEach(async () => {
  await act(async () => root.unmount());
  globalThis.fetch = originalFetch;
  jest.useRealTimers();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

/** Signs in on the form that replaced the booking. */
async function signInAs(id: string) {
  const { api, onSignedIn } = last(SignInForm);
  await act(async () => {
    await api.verifyCode('any@example.test', '123456', 'pl');
    onSignedIn(person(id));
  });
}
const next = () => act(async () => last(StepFooter).onNext!());

it('J095: the same client signs in again and nothing typed is lost', async () => {
  await signInAs('first');
  await next();
  expect(confirmations).toHaveLength(1);
  expect(confirmations[0]!.body).toMatchObject({
    holdToken: 'test-hold',
    name: 'Ada',
    wishes: { mood: 'quiet', note: 'private note' },
    bonusGrosze: 1500,
  });
  expect(released).toEqual([]);
});

it('J096: another account keeps the time but not the wishes and bonuses', async () => {
  await signInAs('second');
  expect(released).toEqual([]);
  await next();
  expect(confirmations).toHaveLength(1);
  expect(confirmations[0]!.body).toMatchObject({ holdToken: 'test-hold' });
  expect(JSON.stringify(confirmations[0]!.body)).not.toContain('private note');
  expect(confirmations[0]!.body.bonusGrosze).toBeUndefined();
});

it('J096: a time with example photos is given back when another account signs in', async () => {
  await signInAs('first');
  await act(async () => row('wishes').onPress());
  const photos = jest
    .mocked(Button)
    .mock.calls.map(([props]) => props)
    .findLast((props) => props.label === DICTIONARIES.pl.wishStep.photosQ)!;
  await act(async () => photos.onPress());
  await next();
  ended = false;
  await next();
  expect(ended).toBe(true);
  jest.mocked(SlotList).mockClear();
  await signInAs('second');
  expect(released).toHaveLength(1);
  await act(async () => last(SlotList).pickTime(slot));
  await act(async () => row('wishes').onPress());
  expect(last(WishesPicker).value).toEqual({ mood: null, drink: null, note: null });
});
