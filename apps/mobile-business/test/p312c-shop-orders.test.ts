import { Children, isValidElement, useEffect, useState, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { BusinessApi } from '../src/api';
import { pl } from '../src/locales/pl';
import { ShopOrdersScreen } from '../src/screens/ShopOrdersScreen';

vi.mock('react-native', () => vi.importActual<object>('react-native-web'));
vi.mock('../src/screens/ToHandSection', () => ({ invalidateVisitReservations: vi.fn() }));
vi.mock('../src/screens/ProductSalesSection', () => ({ invalidateSaleStock: vi.fn() }));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useEffect: vi.fn(),
  useState: vi.fn(),
  useMemo: (fn: () => unknown) => fn(),
  useRef: (current: unknown) => ({ current }),
}));

afterEach(() => {
  vi.useRealTimers();
});

type Control = { children?: ReactNode; label?: string; detail?: string; onPress?: () => void };
function controls(tree: ReactNode): Control[] {
  return Children.toArray(tree).flatMap((node) =>
    isValidElement<Control>(node) ? [node.props, ...controls(node.props.children)] : [],
  );
}

const empty = { orders: [], currency: 'PLN', openCount: 0 };
const pickup = {
  id: 'aabbccdd',
  name: 'Ewa',
  items: [],
  status: 'accepted',
  currency: 'PLN',
  totalGrosze: 1000,
  pickupAt: '2027-01-02T03:30:00Z',
};

function setup() {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2027-01-01T18:00:00Z'));
  const shopOrders = vi.fn(async (): Promise<unknown> => empty);
  const shippingOrders = vi.fn(async (): Promise<unknown> => empty);
  const props = {
    api: { shopOrders, shippingOrders } as unknown as BusinessApi,
    t: pl,
    locale: 'pl' as const,
    salon: {
      orgId: 'org',
      locationId: 'loc',
      role: 'owner' as const,
      city: '',
      currency: 'PLN',
      orgName: 'Org',
      locationName: 'Salon',
      timeZone: 'America/New_York',
    },
    onBack: vi.fn(),
  };
  vi.mocked(useEffect).mockImplementation(() => {});
  vi.mocked(useState).mockImplementation((value?: unknown): [unknown, (v: unknown) => void] => [
    value,
    vi.fn(),
  ]);
  const Orders = ShopOrdersScreen(props).type as (
    p: typeof props & { canShip: boolean },
  ) => ReactNode;

  // Keep the list's state and only repeat effects whose dependencies changed.
  const state: unknown[] = [];
  const deps: React.DependencyList[] = [];
  function render() {
    let i = 0,
      e = 0;
    vi.mocked(useState).mockImplementation((initial?: unknown): [unknown, (v: unknown) => void] => {
      const slot = i++;
      if (slot === state.length) state.push(initial);
      return [
        state[slot],
        (v) => {
          state[slot] = typeof v === 'function' ? v(state[slot]) : v;
        },
      ];
    });
    vi.mocked(useEffect).mockImplementation((fn, next) => {
      const slot = e++;
      // reloadShipping is recreated by the shallow useMemo mock.
      if (deps[slot] && next?.every((d, k) => typeof d === 'function' || d === deps[slot]?.[k]))
        return;
      deps[slot] = next ?? [];
      fn();
    });
    return controls(Orders({ ...props, canShip: true }));
  }
  async function load() {
    render();
    await vi.advanceTimersByTimeAsync(0);
    return render();
  }
  return { shopOrders, shippingOrders, load };
}

it('uses the salon date and time together for a pickup without a zone', async () => {
  const { shippingOrders, load } = setup();
  shippingOrders.mockResolvedValueOnce({ orders: [pickup] });
  expect((await load()).find((c) => c.detail)?.detail).toMatch(/^22:30 ·/);
});

it.each([
  ['shopOrders', {}, pl.day.refresh],
  ['shopOrders', { orders: [null] }, pl.day.refresh],
  ['shippingOrders', { orders: [null] }, pl.retry],
  ['shippingOrders', {}, pl.retry],
  ['shippingOrders', { orders: [{ ...pickup, items: null }] }, pl.retry],
  ['shippingOrders', { orders: [{ ...pickup, pickupAt: 'invalid' }] }, pl.retry],
] as const)('retries %s after incomplete response %j', async (source, body, label) => {
  const screen = setup();
  screen[source].mockResolvedValueOnce(body);
  const retry = (await screen.load()).find((c) => c.label === label);
  expect(retry?.onPress).toBeDefined();
  retry!.onPress!();
  expect((await screen.load()).some((c) => c.children === pl.businessMenu.orders.emptyOpen)).toBe(
    true,
  );
  expect(screen[source]).toHaveBeenCalledTimes(2);
});
