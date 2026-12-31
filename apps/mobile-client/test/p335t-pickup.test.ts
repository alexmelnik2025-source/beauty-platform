import { act, createElement, useEffect, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { basketParts } from '../src/locales/basketParts';
import { PickupTime } from '../src/screens/PickupTime';
import { pickupWords } from '../src/screens/pickupWords';
import { useProductLock } from '../src/screens/VisitProductsCard';
import { orderPickup } from '../src/screens/pickupOrder';
import type { SellerOrder } from '../src/shop';

vi.mock('../src/config', () => ({ API_URL: '' }));
vi.mock('../src/storage', () => ({ tokenStore: { get: async () => 'client' } }));
vi.mock('react-native', () => {
  const wrap = ({ children }: { children: ReactNode }) => children;
  return {
    Platform: { OS: 'web' },
    StyleSheet: { create: (s: unknown) => s },
    View: wrap,
    ScrollView: wrap,
    Text: ({ children }: { children: ReactNode }) => {
      useEffect(() => {
        if (typeof children === 'string') messages.add(children);
      });
      return null;
    },
    ActivityIndicator: () => null,
  };
});
type Action = {
  label?: string;
  accessibilityLabel?: string;
  disabled?: boolean;
  pressed?: boolean;
  onPress: () => void;
};
const actions = new Map<string, Action>();
const messages = new Set<string>();
vi.mock('../src/ui', () => {
  function button(props: Action) {
    const name = props.accessibilityLabel ?? props.label!;
    useEffect(() => {
      actions.set(name, props);
      return () => {
        actions.delete(name);
      };
    });
    return null;
  }
  return { colors: {}, Button: button, Chip: button, Pressable: button, ErrorText: () => null };
});

const words = basketParts.pl;
const when = [words.when, words.choose, 'Studio'].join(', ');
const api = new ClientApi('', { get: async () => null, set: async () => {} });
const items = [{ productId: 'oil', quantity: 2 }];
const order = {
  offer: { salon: { slug: 'studio', name: 'Studio' }, currency: 'PLN' },
  items,
  checkoutItems: items,
  subtotal: 200,
  fee: 0,
  courier: false,
} as SellerOrder;
const timezone = 'Europe/Warsaw';
const pickupAt = '2026-12-31T23:00:00Z';
const schedule = (at = pickupAt) => ({
  timezone,
  days: [{ date: '2027-01-01', slots: [{ time: '00:00', pickupAt: at }] }],
});
const ticket = {
  id: 'one',
  status: 'new',
  paymentMethod: 'at_salon',
  pickupAt,
  pickupTimezone: timezone,
  currency: 'PLN',
  totalGrosze: 200,
  items: [{ ...items[0], name: 'Oil', unitPriceGrosze: 100 }],
};
const onDone = vi.fn();
const confirm = vi.fn(async () => true);
const fetchMock = vi.fn<typeof fetch>();
function Checkout() {
  return createElement(PickupTime, {
    api,
    order,
    locale: 'pl',
    t: DICTIONARIES.pl,
    signedIn: true,
    onDone,
    confirm,
    soldOut: false,
    lock: useProductLock(),
  });
}
let root: Root;
beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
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
  fetchMock.mockReset();
  vi.clearAllMocks();
  messages.clear();
});
async function press(label: string, twice = false) {
  const action = actions.get(label);
  expect(action, label).toBeDefined();
  expect(action!.disabled).toBeFalsy();
  await act(async () => {
    action!.onPress();
    if (twice) action!.onPress();
  });
}
async function choose() {
  fetchMock.mockResolvedValueOnce(Response.json(schedule()));
  await act(async () => root.render(createElement(Checkout)));
  await press(when);
  await press([...actions.keys()].find((label) => label.includes('1'))!);
  await press('00:00');
}
it('keeps midnight selected when the next schedule uses the salon offset', async () => {
  await choose();
  fetchMock.mockResolvedValueOnce(Response.json(schedule('2027-01-01T00:00:00+01:00')));
  await press(
    [...actions.keys()].find((label) => label.includes('00:00') && label.includes('Studio'))!,
  );
  expect(actions.get('00:00')?.pressed).toBe(true);
});
it('clears a vanished time, handles a failed retry and restores available days', async () => {
  await choose();
  fetchMock
    .mockResolvedValueOnce(Response.json({ timezone, days: [{ date: '2027-01-01', slots: [] }] }))
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(Response.json(schedule()));
  await press([...actions.keys()].find((label) => label.includes('00:00'))!);
  expect(messages.has(pickupWords.pl.empty)).toBe(true);
  expect(actions.get(words.chooseTime)?.disabled).toBe(true);
  await press(DICTIONARIES.pl.retry);
  await press(DICTIONARIES.pl.retry);
  expect(actions.has('00:00')).toBe(true);
  expect(actions.has(words.order)).toBe(false);
});
it('posts once on a double tap and reuses the key after a truncated receipt', async () => {
  await choose();
  fetchMock
    .mockResolvedValueOnce(Response.json({ ...ticket, totalGrosze: undefined }))
    .mockResolvedValueOnce(Response.json({ orders: [] }))
    .mockResolvedValueOnce(Response.json(ticket));
  await press(words.order, true);
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(onDone).not.toHaveBeenCalled();
  await press(words.order, true);
  const posts = fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST');
  expect(posts).toHaveLength(2);
  const keys = posts.map(([, init]) => new Headers(init?.headers).get('idempotency-key'));
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
  expect(onDone).toHaveBeenCalledExactlyOnceWith(ticket);
});
it('ignores a late confirmation after leaving the basket', async () => {
  await choose();
  let finish!: (response: Response) => void;
  fetchMock.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await press(words.order, true);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  await act(async () => root.render(null));
  await act(async () => finish(Response.json(ticket)));
  expect(onDone).not.toHaveBeenCalled();
});
it.each([
  { items: [{ ...ticket.items[0], name: ' ' }] },
  { currency: '' },
  { paymentMethod: 'cod' },
  { items: [{ ...ticket.items[0], unitPriceGrosze: null }] },
  { pickupAt: '2027-01-01T23:00:00Z' },
])('rejects an incomplete or mismatched pickup receipt %#', async (patch) => {
  fetchMock.mockResolvedValueOnce(Response.json({ ...ticket, ...patch }));
  await expect(orderPickup('studio', { items, pickupAt }, 'key')).rejects.toThrow(SyntaxError);
});
