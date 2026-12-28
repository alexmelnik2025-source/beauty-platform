import { act, createElement, useEffect, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, ClientApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { basketParts } from '../src/locales/basketParts';
import type { SellerOrder } from '../src/shop';
import { PickupTime } from '../src/screens/PickupTime';
import { pickupWords } from '../src/screens/pickupWords';
import { NearbySalons } from '../src/screens/NearbySalons';
import { useProductLock } from '../src/screens/VisitProductsCard';
import { marketOrders, orderPickup, pickupSchedule, type Ticket } from '../src/screens/pickupOrder';

vi.mock('../src/screens/pickupOrder', () => ({
  marketOrders: vi.fn(),
  orderPickup: vi.fn(),
  pickupSchedule: vi.fn(),
}));
vi.mock('../src/OpenNow', () => ({ useOpenNow: () => null, salonRatingContent: () => null }));
vi.mock('react-native', () => {
  const wrap = ({ children }: { children: ReactNode }) => children;
  return {
    Platform: { OS: 'web' },
    StyleSheet: { create: (s: unknown) => s },
    View: wrap,
    ScrollView: wrap,
    Text: () => null,
    ActivityIndicator: () => null,
  };
});
const buttons = new Map<string, () => void>();
const inputs = new Map<string, (text: string) => void>();
const errors = new Set<string>();
vi.mock('../src/ui', () => {
  function button({
    label,
    accessibilityLabel,
    onPress,
    disabled,
  }: {
    label: string;
    accessibilityLabel: string;
    onPress: () => void;
    disabled: boolean;
  }) {
    const name = label ?? accessibilityLabel;
    useEffect(() => {
      if (!disabled) buttons.set(name, onPress);
      return () => {
        buttons.delete(name);
      };
    });
    return null;
  }
  return {
    colors: {},
    Card: ({ children }: { children: ReactNode }) => children,
    Button: button,
    Chip: button,
    Pressable: button,
    FieldInput: ({
      accessibilityLabel,
      onChangeText,
    }: {
      accessibilityLabel: string;
      onChangeText: (text: string) => void;
    }) => {
      useEffect(() => {
        inputs.set(accessibilityLabel, onChangeText);
        return () => {
          inputs.delete(accessibilityLabel);
        };
      });
      return null;
    },
    ErrorText: ({ children }: { children: string }) => {
      useEffect(() => {
        errors.add(children);
        return () => {
          errors.delete(children);
        };
      });
      return null;
    },
  };
});
const t = DICTIONARIES.pl;
const words = basketParts.pl;
const api = new ClientApi('', { get: async () => null, set: async () => {} });
const onDone = vi.fn();
const when = [words.when, words.choose, 'Studio'].join(', ');
const submit = words.order;
const first = { time: '10:00', pickupAt: '2027-01-12T09:00:00.000Z' };
const next = { time: '10:15', pickupAt: '2027-01-12T09:15:00.000Z' };
const schedule = (slots = [first, next]) => ({
  timezone: 'Europe/Warsaw',
  days: [{ date: '2027-01-12', slots }],
});
const items = [{ productId: 'sku', quantity: 1 }];
const order = {
  offer: { salon: { slug: 'studio', name: 'Studio' }, currency: 'PLN' },
  items,
  subtotal: 1200,
  fee: 0,
  courier: false,
} as SellerOrder;
const lost = new TypeError('offline');
function Checkout({ signedIn }: { signedIn: boolean }) {
  return createElement(PickupTime, {
    api,
    t,
    order,
    locale: 'pl',
    signedIn,
    onDone,
    confirm: async () => true,
    soldOut: false,
    lock: useProductLock(),
  });
}
let root: Root;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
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
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});
async function press(name: string, twice = false) {
  const tap = buttons.get(name)!;
  expect(tap, name).toBeDefined();
  await act(async () => {
    tap();
    if (twice) tap();
  });
}
async function fill(name: string, value: string) {
  await act(async () => inputs.get(name)!(value));
}
async function choose(signedIn = true) {
  vi.mocked(pickupSchedule).mockResolvedValue(schedule());
  await act(async () => root.render(createElement(Checkout, { signedIn })));
  await press(when);
  await press([...buttons.keys()].find((name) => name.includes('12'))!);
  await press(first.time);
}

it('checks the original order after an edit and never posts if the read failed or found it', async () => {
  await choose();
  const ticket = {
    id: 'one',
    salonSlug: 'studio',
    paymentMethod: 'at_salon',
    items,
    pickupAt: first.pickupAt,
    createdAt: new Date().toISOString(),
  } as Ticket;
  vi.mocked(orderPickup).mockRejectedValueOnce(lost);
  vi.mocked(marketOrders)
    .mockRejectedValueOnce(lost)
    .mockResolvedValueOnce({
      orders: [{ ...ticket, salonSlug: 'other' }, { ...ticket, createdAt: '2020-01-01' }, ticket],
    });
  await press(submit);
  // The row now names the chosen time.
  await press([...buttons.keys()].find((name) => name.startsWith(words.pickup))!);
  await press(next.time);
  await press(submit);
  expect(onDone).not.toHaveBeenCalled();
  await press(submit);
  expect(onDone).toHaveBeenCalledExactlyOnceWith(ticket);
  expect(orderPickup).toHaveBeenCalledTimes(1);
});

it('retries a lost guest code once, keeps the time on resend and keeps the order key across codes', async () => {
  const send = vi.spyOn(api, 'shippingCode').mockRejectedValueOnce(lost).mockResolvedValue({});
  await choose(false);
  await fill(t.signIn.email, 'anna@example.org');
  await press(t.signIn.sendCode, true);
  expect(errors.has(t.error.network)).toBe(true);
  expect(send).toHaveBeenCalledTimes(1);
  await press(t.signIn.sendCode, true);
  expect(send).toHaveBeenCalledTimes(2);
  await fill(t.signIn.code, '123456');
  vi.mocked(orderPickup).mockRejectedValue(lost);
  await press(submit);
  await press(t.signIn.resend, true);
  expect(send).toHaveBeenCalledTimes(3);
  await fill(t.signIn.code, '222222');
  await press(submit);
  const key = vi.mocked(orderPickup).mock.calls[0]![2];
  expect(key).toBeTruthy();
  expect(orderPickup).toHaveBeenNthCalledWith(
    2,
    'studio',
    expect.objectContaining({ pickupAt: first.pickupAt }),
    key,
    { email: 'anna@example.org', code: '222222' },
  );
});
it.each(['timeout', 'unmount'])('ignores a late ticket after %s', async (mode) => {
  await choose();
  const late = Promise.withResolvers<Ticket>();
  vi.mocked(orderPickup).mockReturnValue(late.promise);
  await press(submit);
  await act(async () => {
    if (mode === 'timeout') await vi.advanceTimersByTimeAsync(30000);
    else root.render(null);
  });
  await act(async () => late.resolve({ id: 'late' } as Ticket));
  expect(onDone).not.toHaveBeenCalled();
});

it('aborts a stalled schedule and ignores its late hours after retry', async () => {
  const late = Promise.withResolvers<ReturnType<typeof schedule>>();
  vi.mocked(pickupSchedule)
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce(schedule([next]));
  await act(async () => root.render(createElement(Checkout, { signedIn: true })));
  await press(when);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(30000);
  });
  expect(vi.mocked(pickupSchedule).mock.calls[0]![1].aborted).toBe(true);
  await press(t.retry);
  await act(async () => late.resolve(schedule([first])));
  await press([...buttons.keys()].find((name) => name.includes('12'))!);
  expect(buttons.has(first.time)).toBe(false);
  await press(next.time);
});
it('reloads once after INVALID_PICKUP_TIME and keeps the day open', async () => {
  await choose();
  vi.mocked(orderPickup).mockRejectedValueOnce(new ApiError(409, 'expired', 'INVALID_PICKUP_TIME'));
  vi.mocked(pickupSchedule).mockResolvedValueOnce(schedule([next]));
  await press(submit);
  expect(pickupSchedule).toHaveBeenCalledTimes(2);
  expect(errors.has(pickupWords.pl.expired)).toBe(true);
  expect(buttons.has(submit)).toBe(false);
  expect(buttons.has(words.chooseTime)).toBe(false);
  await press(next.time);
  expect(errors.size).toBe(0);
});

it('ignores the old salon, clears prior results and sends one request per retry', async () => {
  type Result = Awaited<ReturnType<ClientApi['directory']>>;
  const list = (name: string) => ({ items: [{ name, slug: name, distanceKm: 1 }] }) as Result;
  const late = Promise.withResolvers<Result>();
  const retry = Promise.withResolvers<Result>();
  const directory = vi
    .spyOn(api, 'directory')
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce(list('Current'))
    .mockRejectedValueOnce(lost)
    .mockReturnValue(retry.promise);
  const open = async (slug: string) =>
    act(async () =>
      root.render(createElement(NearbySalons, { api, t, locale: 'pl', slug, onOpen: vi.fn() })),
    );
  await open('a');
  await open('b');
  await act(async () => late.resolve(list('Old')));
  expect(buttons.has('Current')).toBe(true);
  expect(buttons.has('Old')).toBe(false);
  await open('c');
  const tap = buttons.get(t.retry)!;
  await act(async () => tap());
  await act(async () => tap());
  expect(directory).toHaveBeenCalledTimes(4);
  await act(async () => retry.reject(lost));
  expect(errors.has(t.error.network)).toBe(true);
  expect([...buttons.keys()]).toEqual([t.retry]);
});
