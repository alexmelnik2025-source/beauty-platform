import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import {
  act,
  createElement as h,
  createContext,
  useContext,
  useLayoutEffect,
  type ReactNode,
} from 'react';
import { createRoot } from 'react-dom/client';
import {
  ClientApi,
  ApiError,
  type BookedVisit,
  type ClientAppointment,
  type PublicLocation,
  type Hold,
  type ClientPerson,
} from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { bookingRulesStore } from '../src/storage';
import { BookingScreen } from '../src/screens/BookingScreen';
import { CancelVisit, useVisitChanges, type VisitChangeApi } from '../src/screens/visitChanges';
import { VisitBonus, selectVisitBonus } from '../src/screens/booking/VisitBonus';
import { ShopScreen } from '../src/screens/ShopScreen';
import { marketWords } from '../src/screens/marketWords';

type Control = {
  accessibilityLabel?: string;
  disabled?: boolean;
  'aria-busy'?: boolean;
  onPress: () => void;
};
const controls = new Set<Control>();
const covered = createContext(false);
const hidden = new Set<Control>();
function useControl(props: Control) {
  const behindModal = useContext(covered);
  useLayoutEffect(() => {
    controls.add(props);
    if (behindModal) hidden.add(props);
    return () => {
      controls.delete(props);
      hidden.delete(props);
    };
  }, [props, behindModal]);
  return null;
}
function View(props: { children: ReactNode; 'aria-hidden'?: boolean }) {
  return props['aria-hidden']
    ? h(covered.Provider, { value: true }, props.children)
    : props.children;
}
const loading = new Set<object>();
function Spinner(props: { accessibilityLabel?: string }) {
  useLayoutEffect(() => {
    if (props.accessibilityLabel === t.loading) loading.add(props);
    return () => {
      loading.delete(props);
    };
  }, [props]);
  return null;
}
jest.mock('react-native', () => {
  const rn = jest.requireActual<typeof import('react-native')>('react-native-web');
  const wrap = ({ children }: { children: ReactNode }) => children;
  return {
    ...rn,
    Platform: { ...rn.Platform, OS: 'android' },
    View,
    BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
    ScrollView: wrap,
    Modal: wrap,
    KeyboardAvoidingView: wrap,
    Text: () => null,
    TextInput: () => null,
    Image: () => null,
    Switch: () => null,
    Pressable: useControl,
    ActivityIndicator: Spinner,
    useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
  };
});
jest.mock('expo-secure-store', () => ({ getItemAsync: async () => null }));
jest.mock('expo-image-picker', () => ({}));
jest.mock('../src/KeyboardSafe', () => ({
  KeyboardSafe: ({ children }: { children: ReactNode }) => children,
  useKeyboardFooter: () => ({ inset: 0 }),
}));
jest.mock('../src/screens/market/useMarketStock', () => ({
  useMarketStock: () => ({ rows: [], refreshCard: jest.fn() }),
}));
jest.mock('../src/screens/market/MarketCatalog', () => ({
  initialCatalog: {},
  MarketCatalog: () => null,
}));
jest.mock('../src/screens/MarketOrders', () => ({ useMarketOrders: () => ({ rows: [] }) }));
jest.mock('../src/screens/market/useSavedProducts', () => ({
  useSavedProducts: () => ({ ids: [] }),
}));
const t = DICTIONARIES.ru;
const copy = { t, locale: 'ru' } as const;
let api: ClientApi;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2030-01-15T07:00:00Z') });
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
  api = new ClientApi('', { get: async () => null, set: async () => {} });
  jest.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
});
afterEach(async () => {
  await act(async () => root.unmount());
  jest.restoreAllMocks();
  jest.useRealTimers();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});
function button(label: string) {
  const found = [...controls].find((p) => p.accessibilityLabel?.startsWith(label));
  if (!found)
    throw new Error(
      'Missing ' + label + ' among ' + [...controls].map((p) => p.accessibilityLabel).join(', '),
    );
  return found;
}
async function doubleTap(label: string, request: unknown, check: () => void) {
  const target = button(label);
  expect(target.disabled).toBeFalsy();
  await act(async () => {
    target.onPress();
    target.onPress();
  });
  expect(request).toHaveBeenCalledTimes(1);
  check();
  await act(async () => {
    await jest.advanceTimersByTimeAsync(1000);
  });
  expect(request).toHaveBeenCalledTimes(1);
  check();
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const slot = {
  date: '2030-01-15',
  time: '11:00',
  start: '2030-01-15T10:00:00Z',
  staffIds: ['ola'],
  discountPercent: null,
};
const visit = {
  ...slot,
  id: 'visit',
  timezone: 'Europe/Warsaw',
  staff: { id: 'ola' },
  status: 'confirmed',
  canChange: true,
} as unknown as BookedVisit;

it('blocks confirmation and dismissal until the one cancellation returns', async () => {
  const pending = deferred<BookedVisit>();
  const cancel = jest.fn<VisitChangeApi<BookedVisit>['cancel']>().mockReturnValue(pending.promise);
  const onVisit = jest.fn();
  let changes!: ReturnType<typeof useVisitChanges<BookedVisit>>;
  function Panel() {
    changes = useVisitChanges({
      client: api,
      api: { cancel, appointment: async () => visit, reschedule: async () => visit },
      visit,
      t,
      onVisit,
      refresh: async () => {},
    });
    return changes.asking ? h(CancelVisit, { ...copy, changes, visit }) : null;
  }
  await act(async () => root.render(h(Panel)));
  await act(async () => changes.askCancel());
  await doubleTap(t.visit.cancelYes, cancel, () => {
    expect(button(t.visit.cancelYes)).toMatchObject({ disabled: true, 'aria-busy': true });
    expect(button(t.visit.cancelNo).disabled).toBe(true);
    expect(onVisit).not.toHaveBeenCalled();
  });
  const updated = { ...visit, status: 'cancelled' as const, canChange: false };
  await act(async () => pending.resolve(updated));
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(onVisit.mock.calls).toEqual([[updated]]);
  expect(changes).toMatchObject({ asking: false, busy: false });
});

it('locks bonus payment until the reservation returns', async () => {
  const pending = deferred<ClientAppointment>();
  const reserve = jest.spyOn(api, 'reserveBonus').mockReturnValue(pending.promise);
  const label = 'Заплатить бонусами';
  await act(async () =>
    root.render(
      h(VisitBonus, {
        ...copy,
        api,
        quoted: 2500,
        selected: 0,
        disabled: false,
        onSessionEnded: jest.fn(),
        onSelect: async (amount, retry) => {
          await selectVisitBonus(api, visit as ClientAppointment, amount, retry);
        },
      }),
    ),
  );
  await doubleTap(label, reserve, () => expect(button(label).disabled).toBe(true));
  expect(reserve).toHaveBeenCalledWith(visit.id, 2500);
  await act(async () =>
    pending.resolve({ ...visit, reservedBonusGrosze: 2500 } as ClientAppointment),
  );
  expect(reserve).toHaveBeenCalledTimes(1);
  expect(button(label).disabled).toBeFalsy();
});

it('keeps the booking button busy until the server refuses confirmation', async () => {
  const salon = {
    slug: 'studio',
    name: 'Studio',
    timezone: 'Europe/Warsaw',
    currency: 'PLN',
    services: [{ id: 'cut', name: 'Cut', priceGrosze: 5000, durationMinutes: 30 }],
    staff: [{ id: 'ola', displayName: 'Ola', serviceIds: ['cut'], languages: [], prices: [] }],
  } as unknown as PublicLocation;
  jest.spyOn(bookingRulesStore, 'accepted').mockResolvedValue(true);
  jest
    .spyOn(api, 'clientContact')
    .mockResolvedValue({ name: 'Anna', email: 'anna@example.org', phone: '+48500100200' });
  jest.spyOn(ClientApi.prototype, 'availability').mockResolvedValue({
    slots: [slot],
    timezone: salon.timezone,
    serviceId: 'cut',
    durationMinutes: 30,
  });
  const hold = {
    ...slot,
    holdId: 'hold',
    holdToken: 'token',
    expiresAt: '2030-01-15T07:10:00Z',
    staff: salon.staff[0],
  } as unknown as Hold;
  jest.spyOn(api, 'hold').mockResolvedValue(hold);
  jest.spyOn(api, 'releaseHold').mockResolvedValue(undefined);
  jest.spyOn(api, 'visitBonus').mockResolvedValue({ availableGrosze: 0 });
  const pending = deferred<never>();
  const confirm = jest.spyOn(api, 'confirmBookingSignedIn').mockReturnValue(pending.promise);
  await act(async () =>
    root.render(
      h(BookingScreen, {
        ...copy,
        api,
        salon,
        person: { id: 'anna', email: 'anna@example.org' } as ClientPerson,
        preset: { serviceId: 'cut', productsSavedForNext: true },
        onSignedIn: jest.fn(),
        onSessionEnded: jest.fn(),
        onBack: jest.fn(),
        onFinished: jest.fn(),
        onChanged: jest.fn(),
      }),
    ),
  );
  await act(async () => {
    button(slot.time).onPress();
  });
  await doubleTap(t.book.reserve, confirm, () =>
    expect(button(t.book.reserve)).toMatchObject({ disabled: true, 'aria-busy': true }),
  );
  expect(confirm.mock.calls[0]?.[0]).toMatchObject({ holdId: hold.holdId });
  await act(async () => pending.reject(new ApiError(400, 'Invalid')));
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(button(t.book.reserve).disabled).toBeFalsy();
});

it('covers the product with the loading basket beyond the rapid tap interval', async () => {
  jest.spyOn(api, 'shopProduct').mockResolvedValue({
    id: 'oil',
    name: 'Oil',
    brand: null,
    category: 'hair_care',
    fromPriceGrosze: 2500,
    photoId: null,
    ean: null,
    description: null,
    offers: [
      {
        productId: 'oil',
        marketOfferId: 'offer',
        available: true,
        fulfillment: ['pickup_at_salon'],
        priceGrosze: 2500,
        currency: 'PLN',
        salon: { name: 'Studio', slug: 'studio', city: 'Warszawa', addressLine: 'Polna 2' },
      },
    ],
  });
  jest.spyOn(api, 'marketBasket').mockResolvedValue({
    revision: 1,
    country: 'PL',
    currency: 'PLN',
    parts: [],
    unavailable: [],
    calculation: null,
    totalGrosze: 0,
  });
  const pending = deferred<never>();
  const add = jest.spyOn(api, 'setBasketItem').mockReturnValue(pending.promise);
  await act(async () =>
    root.render(
      h(ShopScreen, {
        ...copy,
        api,
        routeKey: 1,
        active: true,
        initialCardId: 'oil',
        signedIn: true,
        personId: 'anna',
        onBack: jest.fn(),
        onSignedIn: jest.fn(),
        onSessionEnded: jest.fn(),
        onOpenSalon: jest.fn(),
        onBookWith: jest.fn(),
      }),
    ),
  );
  expect(hidden.has(button(marketWords.ru.add))).toBe(false);
  expect(loading.size).toBe(0);
  await doubleTap(marketWords.ru.add, add, () => {
    expect(hidden.has(button(marketWords.ru.add))).toBe(true);
    expect(loading.size).toBe(1);
  });
  expect(add).toHaveBeenCalledWith('offer', 1, 1);
  await act(async () => pending.reject(new ApiError(400, 'Invalid')));
  expect(add).toHaveBeenCalledTimes(1);
  expect(loading.size).toBe(0);
});
