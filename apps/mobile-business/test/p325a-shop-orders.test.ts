import {
  Children,
  isValidElement,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { pl } from '../src/locales/pl';
import { simpleShopWords } from '../src/screens/simpleShopWords';
import { ShopOrdersScreen } from '../src/screens/ShopOrdersScreen';
import type { BusinessApi } from '../src/api';
import { en } from '../src/locales/en';
import { uk } from '../src/locales/uk';
import { ru } from '../src/locales/ru';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useCallback: (fn: unknown) => fn,
  useEffect: vi.fn(),
  useMemo: vi.fn(),
  useRef: vi.fn(),
  useState: vi.fn(),
}));
vi.mock('../src/screens/ToHandSection', () => ({ invalidateVisitReservations: vi.fn() }));
vi.mock('../src/screens/ProductSalesSection', () => ({ invalidateSaleStock: vi.fn() }));

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

type Control = {
  action?: string;
  onHand?: () => void;
  label?: string;
  accessibilityLabel?: string;
  children?: ReactNode;
  disabled?: boolean;
  onPress?: () => void;
  product?: string;
  a11yLabel?: string;
  style?: { maxWidth?: string | number };
  onLayout?: (e: { nativeEvent: { layout: { height: number; width: number } } }) => void;
};
function controls(node: ReactNode): Control[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement<Control>(child) ? [child.props, ...controls(child.props.children)] : [],
  );
}

// Shallow render with independent hook storage for each component, including row locks.
function mount(render: () => ReactNode) {
  const state: unknown[] = [];
  const refs: { current: unknown }[] = [];
  const effects: { deps?: React.DependencyList; cleanup: ReturnType<React.EffectCallback> }[] = [];
  const memo: { value: unknown; deps: React.DependencyList }[] = [];
  return () => {
    let i = 0,
      r = 0,
      e = 0,
      m = 0;
    vi.mocked(useState).mockImplementation((initial?: unknown): [unknown, (v: unknown) => void] => {
      const slot = i++;
      if (slot === state.length) state.push(typeof initial === 'function' ? initial() : initial);
      return [
        state[slot],
        (v) => {
          state[slot] = typeof v === 'function' ? v(state[slot]) : v;
        },
      ];
    });
    vi.mocked(useRef).mockImplementation((value: unknown) => (refs[r++] ??= { current: value }));
    vi.mocked(useMemo).mockImplementation((fn, deps) => {
      const slot = m++;
      const prev = memo[slot];
      if (prev && deps.every((v, k) => prev.deps[k] === v)) return prev.value;
      const value = fn();
      memo[slot] = { deps, value };
      return value;
    });
    vi.mocked(useEffect).mockImplementation((fn, deps) => {
      const index = e++;
      const prev = effects[index];
      if (prev && deps?.every((d, k) => d === prev.deps?.[k])) return;
      prev?.cleanup?.();
      effects[index] = { deps, cleanup: fn() };
    });
    const tree = render();
    const items = controls(tree);
    return {
      tree,
      items,
      find: (label: string) =>
        items.find((c) => c.label === label || c.accessibilityLabel === label),
    };
  };
}
const empty = { orders: [], currency: 'PLN', openCount: 0 };
const pickup = {
  id: 'abcd1234',
  name: 'Ewa',
  status: 'accepted',
  pickupAt: '2027-01-03T11:00:00Z',
  currency: 'PLN',
  totalGrosze: 1000,
  items: [{ name: 'Maska', quantity: 1 }],
};
const visit = {
  id: 'v',
  appointmentId: 'a',
  name: 'Maska',
  quantity: 1,
  totalGrosze: 1000,
  visitDate: '2027-01-03',
  visitTime: '12:00',
  canHandOver: true,
};
const o = pl.businessMenu.orders;

function setup(locale: 'pl' | 'en' | 'ru' | 'uk' = 'pl') {
  vi.useFakeTimers();
  const api = {
    shopOrders: vi.fn(async (): Promise<unknown> => empty),
    shippingOrders: vi.fn(async (): Promise<unknown> => empty),
    updateShippingOrder: vi.fn(),
    reservationAction: vi.fn(),
    visitReservations: vi.fn(),
  };
  const props = {
    api: api as unknown as BusinessApi,
    t: { pl, en, uk, ru }[locale],
    locale,
    salon: {
      orgId: 'org',
      locationId: 'loc',
      role: 'owner' as const,
      city: '',
      currency: 'PLN',
      orgName: 'Org',
      locationName: 'Salon',
    },
    onBack: vi.fn(),
    canShip: true,
  };
  const Orders = (mount(() => ShopOrdersScreen(props))().tree as React.ReactElement).type as (
    p: typeof props,
  ) => ReactNode;
  const render = mount(() => Orders(props));
  async function load() {
    render();
    await vi.advanceTimersByTimeAsync(0);
    return render();
  }
  function handTwice() {
    render().items.find((c) => c.action === o.handOver)!.onPress!();
    const hand = render().items.find((c) => c.onHand)!.onHand!;
    hand();
    hand();
  }
  return { api, render, load, handTwice };
}

it('announces empty results only after both reads and refreshes both lists', async () => {
  const { api, load, render } = setup();
  expect(render().items.some((c) => c.children === o.emptyOpen)).toBe(false);
  const list = await load();
  expect(list.items.some((c) => c.children === o.emptyOpen)).toBe(true);
  list.items.find((c) => c.a11yLabel === pl.day.refresh)!.onPress!();
  (await load()).find(simpleShopWords.pl.given)!.onPress!();
  expect((await load()).items.some((c) => c.children === o.emptyDone)).toBe(true);
  expect(api.shippingOrders).toHaveBeenCalledTimes(2);
  expect(api.shopOrders).toHaveBeenCalledTimes(3);
});

it.each([
  { currency: '' },
  { totalGrosze: undefined },
  { items: [{}] },
  { status: undefined },
  { createdAt: 'bad' },
  { id: 42 },
])('offers retry for incomplete shipping data %j', async (patch) => {
  const { api, load } = setup();
  api.shippingOrders.mockResolvedValueOnce({ orders: [{ ...pickup, ...patch }] });
  (await load()).find(pl.retry)!.onPress!();
  expect((await load()).items.some((c) => c.children === o.emptyOpen)).toBe(true);
});

it.each([
  { appointmentId: undefined },
  { visitDate: 'bad' },
  { totalGrosze: undefined },
  { clientName: 42 },
  { updatedAt: 'bad' },
])('rejects unsafe visit data %j before caching', async (patch) => {
  const { api, load } = setup();
  api.shopOrders.mockResolvedValueOnce({ ...empty, orders: [{ ...visit, ...patch }] });
  (await load()).find(pl.day.refresh)!.onPress!();
  expect((await load()).items.some((c) => c.children === o.emptyOpen)).toBe(true);
});

it.each([{ id: 'other' }, { items: null }, { pickupAt: undefined }, { status: 'accepted' }])(
  'verifies a mismatched pickup reply %j without reporting success',
  async (patch) => {
    const { api, load, handTwice, render } = setup();
    api.shippingOrders.mockResolvedValue({ orders: [pickup] });
    api.updateShippingOrder.mockResolvedValue({ ...pickup, status: 'delivered', ...patch });
    await load();
    handTwice();
    await vi.advanceTimersByTimeAsync(0);
    expect(render().items.some((c) => c.children === o.success)).toBe(false);
    expect((await load()).items.some((c) => c.action === o.handOver && !c.disabled)).toBe(true);
    expect(api.shippingOrders).toHaveBeenCalledTimes(2);
    expect(api.updateShippingOrder).toHaveBeenCalledTimes(1);
  },
);

it('keeps pickup locked after a lost write and failed check until retry confirms delivery', async () => {
  const { api, load, handTwice, render } = setup();
  api.shippingOrders
    .mockResolvedValueOnce({ orders: [pickup] })
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce({ orders: [{ ...pickup, status: 'delivered' }] });
  api.updateShippingOrder.mockRejectedValue(new Error());
  await load();
  handTwice();
  await vi.advanceTimersByTimeAsync(0);
  await load();
  expect(render().items.find((c) => c.action === o.handOver)?.disabled).toBe(true);
  render().find(pl.retry)!.onPress!();
  expect((await load()).items.some((c) => c.children === o.success)).toBe(true);
  expect(api.updateShippingOrder).toHaveBeenCalledTimes(1);
});

it('reloads visits when verification after a lost response is incomplete', async () => {
  const { api, load, handTwice } = setup();
  api.shopOrders.mockResolvedValue({ ...empty, orders: [visit] });
  api.reservationAction.mockRejectedValue(new Error());
  api.visitReservations.mockResolvedValue({});
  await load();
  handTwice();
  await vi.advanceTimersByTimeAsync(0);
  expect((await load()).items.some((c) => c.children === pl.error.network)).toBe(true);
  expect(api.reservationAction).toHaveBeenCalledTimes(1);
  expect(api.shopOrders).toHaveBeenCalledTimes(2);
});

it('allows the visit hint to wrap at 320 px with a doubled back label', async () => {
  const { api, load, render } = setup();
  api.shopOrders.mockResolvedValue({
    ...empty,
    orders: [{ ...visit, appointmentId: undefined, canHandOver: false }],
  });
  const list = await load();
  list.items.find((c) => c.onLayout)!.onLayout!({
    nativeEvent: { layout: { width: 320, height: 36 } },
  });
  expect(render().items.find((c) => c.children === o.afterVisit)?.style?.maxWidth).toBe('100%');
});

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'includes quantity and customer in %s accessible labels of deliveries',
  async (locale) => {
    const { api, load } = setup(locale);
    const words = { pl, en, uk, ru }[locale].businessMenu.orders;
    const counts = [0, 1, 2, 5, 11, 12, 13, 14, 22];
    api.shippingOrders.mockResolvedValue({
      orders: counts.map((n) => ({
        ...pickup,
        pickupAt: undefined,
        id: 'order' + n,
        items:
          n === 0
            ? []
            : n === 1
              ? pickup.items
              : [
                  { name: 'A', quantity: 1 },
                  { name: 'B', quantity: n - 1 },
                ],
      })),
    });
    const cards = (await load()).items.filter((c) => c.product);
    expect(cards.map((c) => c.product)).toEqual(
      counts.map((n) =>
        n === 1
          ? 'Maska'
          : n + ' ' + (locale !== 'en' && (n === 2 || n === 22) ? words.few : words.many),
      ),
    );
    cards.forEach((c) => expect(c.label).toContain('Ewa · ' + c.product));
  },
);

it('rejects invalid visit currency before rendering prices', async () => {
  const { api, load } = setup();
  api.shopOrders.mockResolvedValueOnce({ ...empty, currency: '?', orders: [visit] });
  expect((await load()).find(pl.day.refresh)).toBeDefined();
});

it('names every product of a pickup, with the quantity', async () => {
  const { api, load } = setup();
  api.shippingOrders.mockResolvedValue({
    orders: [{ ...pickup, items: [...pickup.items, { name: 'Olejek', quantity: 2 }] }],
  });
  const card = (await load()).items.find((c) => c.action === o.handOver)!;
  expect(card.product).toBe('Maska, Olejek × 2');
  expect(card.label).toContain('Ewa · Maska, Olejek × 2');
});
