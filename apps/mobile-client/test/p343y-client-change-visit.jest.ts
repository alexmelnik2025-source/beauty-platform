import { afterEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ClientApi, type ClientAppointment, type ClientWaitlistEntry } from '../src/api';
import { formatPrice } from '../src/format';
import { pl } from '../src/locales/pl';
import { appointmentFromPush } from '../src/push';
import { PushVisit } from '../src/screens/PushVisit';
import { VisitsScreen } from '../src/screens/VisitsScreen';

jest.mock('expo-secure-store', () => ({}));
jest.mock('../src/screens/profile/ProfileIcon', () => ({}));
jest.mock('../src/WishPhotosPicker', () => ({ VisitPhotos: () => null }));
jest.mock('../src/screens/VisitProductsCard', () => ({ VisitProductsCard: () => null }));
jest.mock('../src/screens/ShippingCheckout', () => ({}));
jest.mock('../src/ReviewCard', () => ({ ReviewCard: () => null }));

// Track only mounted controls and text, including when Activity hides the list.
type Leaf = {
  children?: ReactNode;
  label?: string;
  a11yLabel?: string;
  accessibilityLabel?: string;
  disabled?: boolean;
  busy?: boolean;
  onPress?: () => void;
  onValueChange?: (value: boolean) => void;
  value?: boolean;
};
const mounted = new Set<Leaf>();
function Leaf(props: Leaf) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return null;
}
function Container({ children }: Leaf) {
  return children;
}
jest.mock('react-native', () => ({
  Platform: { OS: 'web' },
  StyleSheet: { create: (s: unknown) => s },
  BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
  useWindowDimensions: () => ({ fontScale: 1 }),
  ScrollView: Container,
  View: Container,
  Text: Leaf,
  Switch: Leaf,
  RefreshControl: () => null,
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Button: Leaf,
  Pressable: Leaf,
  Chip: Leaf,
  Card: Container,
  Heading: Leaf,
  LoadingCards: () => null,
  ErrorText: Leaf,
}));

const control = (name: string) =>
  [...mounted].find((p) => (p.accessibilityLabel ?? p.label) === name);
const hasText = (text: string) => [...mounted].some((p) => p.children === text);
async function press(name: string) {
  const button = control(name);
  if (!button?.onPress || button.disabled || button.busy) throw new Error('Unavailable: ' + name);
  await act(async () => button.onPress!());
}

let root: ReturnType<typeof createRoot>;
afterEach(async () => {
  await act(async () => root.unmount());
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const visit = {
  id: 'visit',
  status: 'confirmed',
  canChange: true,
  timezone: 'Europe/Warsaw',
  date: '2099-01-15',
  time: '11:00',
  start: '2099-01-15T10:00:00Z',
  end: '2099-01-15T11:00:00Z',
  changeableUntil: '2099-01-14T10:00:00Z',
  salon: { slug: 'studio', name: 'Studio', addressLine: 'Polna 1', city: 'Warszawa' },
  staff: { id: 'ola', displayName: 'Ola' },
  service: { id: 'cut', name: 'Cut', durationMinutes: 60, priceGrosze: 10000 },
  currency: 'PLN',
  coupons: [],
  discountGrosze: 0,
  availableBonusGrosze: 2000,
  reservedBonusGrosze: 0,
} as unknown as ClientAppointment;
const slot = {
  date: '2099-01-16',
  time: '14:00',
  start: '2099-01-16T13:00:00Z',
  staffIds: ['ola'],
  discountPercent: null,
};
const moved = { ...visit, ...slot, end: '2099-01-16T14:00:00Z', reservedBonusGrosze: 2000 };
const cancelled = {
  ...moved,
  status: 'cancelled' as const,
  canChange: false,
  reservedBonusGrosze: 0,
};

it('moves a visit from a reminder with bonuses, then refreshes the waitlist after cancellation', async () => {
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
  const api = new ClientApi('', { get: async () => null, set: async () => {} });
  jest.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
  const read = jest.spyOn(api, 'appointment').mockResolvedValue(visit);
  jest.spyOn(api, 'visitCoupons').mockResolvedValue({ tier: null, available: [], applied: [] });
  const reserve = jest
    .spyOn(api, 'reserveBonus')
    .mockResolvedValue({ ...visit, reservedBonusGrosze: 2000 });
  jest.spyOn(api, 'freeTimes').mockResolvedValue({
    timezone: visit.timezone,
    serviceId: 'cut',
    durationMinutes: 60,
    slots: [slot],
  });
  const move = jest.spyOn(api, 'reschedule').mockResolvedValue(moved);
  const cancel = jest.spyOn(api, 'cancel').mockResolvedValue(cancelled);
  const shared = {
    api,
    t: pl,
    locale: 'pl' as const,
    onBook: jest.fn(),
    onSessionEnded: jest.fn(),
  };
  const onChanged = jest.fn();
  const openReminder = async (type: string) => {
    const id = appointmentFromPush({ type, appointmentId: visit.id });
    expect(id).toBe(visit.id);
    await act(async () =>
      root.render(createElement(PushVisit, { ...shared, id: id!, onChanged, onBack: jest.fn() })),
    );
  };
  await openReminder('client_reminder_days');
  expect(read).toHaveBeenCalledWith(visit.id, expect.any(AbortSignal));
  const bonus = () =>
    [...mounted].find((p) => p.onValueChange && p.accessibilityLabel?.includes(pl.bonuses.mine));
  expect(bonus()?.value).toBe(false);
  await act(async () => bonus()!.onValueChange!(true));
  expect(reserve).toHaveBeenCalledWith(visit.id, 2000);
  await press(pl.visit.move);
  await press(slot.time);
  await press(pl.visit.moveYes);
  expect(move).toHaveBeenCalledWith(visit.id, slot.start, expect.any(String));
  expect(onChanged).toHaveBeenLastCalledWith(moved);
  expect(hasText(pl.visit.moved)).toBe(true);
  expect(bonus()?.value).toBe(true);
  const due = formatPrice(8000, 'PLN', 'pl');
  expect(hasText(due)).toBe(true);

  read.mockResolvedValue(moved);
  const list = jest
    .spyOn(api, 'appointments')
    .mockImplementation(async (scope) => ({ items: scope === 'upcoming' ? [moved] : [] }));
  const waiting = {
    id: 'wait',
    date: slot.date,
    salon: { name: 'Studio', timezone: visit.timezone },
    serviceName: 'Color',
    status: 'waiting',
  } as ClientWaitlistEntry;
  const refreshed = Promise.withResolvers<Awaited<ReturnType<ClientApi['waitlist']>>>();
  const waitlist = jest
    .spyOn(api, 'waitlist')
    .mockResolvedValueOnce({ items: [] })
    .mockReturnValue(refreshed.promise);
  await act(async () =>
    root.render(
      createElement(VisitsScreen, {
        ...shared,
        section: 'visits',
        person: {
          id: 'client',
          email: 'client@example.test',
          locale: 'pl',
          receiveVisitSummary: true,
        },
        favoritesVersion: 0,
        onLocale: jest.fn(),
        onAppearance: () => {},
        onDeleteAccount: () => {},
        onOpenSalon: jest.fn(),
        onSignOut: async () => {},
        onVoucherOrder: jest.fn(),
        onBuyVoucher: jest.fn(),
      }),
    ),
  );
  const row = slot.time + ' Cut, Studio';
  expect(waitlist).toHaveBeenCalledTimes(1);
  await press(row);
  await press(pl.visit.cancel);
  expect(hasText(due)).toBe(true);
  await press(pl.visit.cancelYes);
  expect(cancel).toHaveBeenCalledWith(visit.id, expect.any(String));
  expect(hasText(pl.visit.cancelled)).toBe(true);
  expect(bonus()).toBeUndefined();
  expect(hasText(due)).toBe(false);
  list.mockResolvedValue({ items: [] });
  read.mockResolvedValue(cancelled);
  await press(pl.visit.back);
  expect(waitlist).toHaveBeenCalledTimes(2);
  expect(control(row)).toBeUndefined();
  expect(control(pl.waitlist.leave)).toBeUndefined();
  await act(async () => refreshed.resolve({ items: [waiting] }));
  expect(control(pl.waitlist.leave)?.a11yLabel).toContain(waiting.serviceName);
  expect(control(row)).toBeUndefined();

  // A delayed reminder must not restore the old time or allow another change.
  await openReminder('client_reminder');
  expect(hasText(pl.visits.status.cancelled)).toBe(true);
  expect(control(pl.visit.move)).toBeUndefined();
  expect(control(pl.visit.cancel)).toBeUndefined();
  expect(bonus()).toBeUndefined();
  expect(reserve).toHaveBeenCalledTimes(1);
});
