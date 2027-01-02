import React, { act, createElement, type ReactNode } from 'react';
import { StyleSheet, type PressableProps, type ViewProps } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BusinessApi } from '../src/api';
import { pl } from '../src/locales/pl';
import type { SalonChoice } from '../src/screens/SalonsScreen';
import { ShopOrdersScreen, shippingCache } from '../src/screens/ShopOrdersScreen';

const buttons = new Map<string, PressableProps>();
const views = new Map<string, ViewProps>();
vi.mock('../src/screens/PickupSearch', () => ({ PickupSearch: () => null }));
vi.mock('../src/screens/ToHandSection', () => ({ invalidateVisitReservations: vi.fn() }));
vi.mock('../src/screens/ProductSalesSection', () => ({ invalidateSaleStock: vi.fn() }));
vi.mock('react-native', async () => {
  function capture<T extends { accessibilityLabel?: string }>(map: Map<string, T>, props: T) {
    React.useLayoutEffect(() => {
      const label = props.accessibilityLabel;
      if (!label) return;
      map.set(label, props);
      return () => {
        map.delete(label);
      };
    }, [map, props]);
  }
  const children = ({ children }: { children?: ReactNode }) => children;
  return {
    ...(await vi.importActual<object>('react-native-web')),
    useWindowDimensions: () => ({ width: 320, height: 568, fontScale: 2, scale: 1 }),
    ScrollView: children,
    Modal: children,
    KeyboardAvoidingView: children,
    Text: () => null,
    View: (props: ViewProps) => {
      capture(views, props);
      return props.children;
    },
    Pressable: (props: PressableProps) => {
      capture(buttons, props);
      return null;
    },
  };
});
const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot({
    nodeType: 11,
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

const items = [
  { name: 'Maska', quantity: 1 },
  { name: 'Żel', quantity: 2 },
];
const order = {
  id: 'ab123456',
  name: 'Ewa',
  items,
  status: 'new',
  currency: 'PLN',
  totalGrosze: 2600,
};
const s = pl.shipping;
function setup() {
  const salon = { orgId: 'org', locationId: 'loc', role: 'owner' } as SalonChoice;
  const shippingOrders = vi.fn().mockResolvedValue({ orders: [order] });
  const updateShippingOrder = vi.fn();
  const api = {
    shippingOrders,
    updateShippingOrder,
    shopOrders: async () => ({ orders: [], openCount: 0, currency: 'PLN' }),
    orderReturns: async () => ({ orders: [] }),
  } as unknown as BusinessApi;
  const mount = () =>
    act(async () =>
      root.render(
        createElement(ShopOrdersScreen, { api, salon, t: pl, locale: 'pl', onBack: vi.fn() }),
      ),
    );
  return {
    mount,
    shippingOrders,
    updateShippingOrder,
    cached: () => shippingCache.peek(salon, 'org/loc'),
  };
}
function card() {
  return [...buttons.keys()].find((label) => label.includes('Ewa'))!;
}
async function press(label: string, twice = false) {
  const button = buttons.get(label);
  expect(button?.accessibilityRole, label).toBe('button');
  expect(button?.disabled).toBeFalsy();
  await act(async () => {
    button!.onPress!({} as never);
    if (twice) button!.onPress!({} as never);
  });
}
it.each([
  null,
  {},
  { orders: [{ ...order, totalGrosze: -1 }] },
  { orders: [{ ...order, totalGrosze: 1.5 }] },
  { orders: [{ ...order, items: [{ name: ' ', quantity: 1 }] }] },
])('retries incomplete lists without caching %j', async (response) => {
  const { mount, shippingOrders, cached } = setup();
  shippingOrders.mockResolvedValueOnce(response).mockResolvedValueOnce({ orders: [] });
  await mount();
  expect(cached()).toBeUndefined();
  await press(pl.retry);
  expect(cached()).toEqual([]);
  expect(buttons.has(pl.day.refresh)).toBe(true);
});

it.each(['network', 'partial', 'amount'])(
  'verifies a double tap after %s and allows one retry',
  async (failure) => {
    const { mount, shippingOrders, updateShippingOrder, cached } = setup();
    const accepted = { ...order, status: 'accepted' };
    if (failure === 'network') updateShippingOrder.mockRejectedValueOnce(new Error('offline'));
    else
      updateShippingOrder.mockResolvedValueOnce({
        ...accepted,
        ...(failure === 'partial' ? { items: items.slice(1) } : { totalGrosze: -1 }),
      });
    updateShippingOrder.mockResolvedValueOnce(accepted);
    await mount();
    expect(card()).toContain(s.accept);
    await press(card());
    const item = [...views.keys()].find((label) => label.startsWith('Żel · '))!;
    expect(item).toContain('2');
    expect(StyleSheet.flatten(views.get(item)?.style)).toMatchObject({
      flexDirection: 'column',
      alignItems: 'stretch',
    });
    expect(buttons.has(s.back)).toBe(true);
    await press(s.accept, true);
    expect(updateShippingOrder).toHaveBeenCalledTimes(1);
    expect(shippingOrders).toHaveBeenCalledTimes(2);
    expect(cached()).toEqual([order]);
    await press(s.accept, true);
    expect(updateShippingOrder).toHaveBeenCalledTimes(2);
    expect(cached()).toEqual([accepted]);
    expect(buttons.has(s.accept)).toBe(false);
    expect(buttons.has(s.ship)).toBe(true);
  },
);

it('ignores a late list after leaving and reopening the screen', async () => {
  const { mount, shippingOrders, cached } = setup();
  let finish!: (response: object) => void;
  shippingOrders.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await mount();
  await act(async () => root.render(null));
  await mount();
  await act(async () => finish({ orders: [] }));
  expect(cached()).toEqual([order]);
  expect(card()).toContain(s.accept);
});

it('checks a pickup again when the handover reply drops one product', async () => {
  const { mount, shippingOrders, updateShippingOrder, cached } = setup();
  const pickup = { ...order, status: 'accepted', pickupAt: '2027-01-03T11:00:00Z' };
  shippingOrders.mockResolvedValue({ orders: [pickup] });
  updateShippingOrder.mockResolvedValue({ ...pickup, status: 'delivered', items: items.slice(1) });
  await mount();
  await press(card());
  const cardPayment = buttons.get(pl.visit.paymentMethods.card)!;
  expect(cardPayment.accessibilityRole).toBe('radio');
  await act(async () => {
    cardPayment.onPress!({} as never);
  });
  await press(pl.businessMenu.orders.confirmHand, true);
  expect(updateShippingOrder).toHaveBeenCalledTimes(1);
  expect(shippingOrders).toHaveBeenCalledTimes(2);
  expect(cached()).toEqual([pickup]);
});
