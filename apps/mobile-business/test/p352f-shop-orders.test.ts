import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { StyleSheet, type ViewStyle, type StyleProp } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BusinessApi, ShippingOrder } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { groupOrders, type WaitingOrder } from '../src/orderGroups';
import { readShipping, useOrderCount } from '../src/screens/orderReads';
import { HandoverSheet } from '../src/screens/OrderSheet';
import type { SalonChoice } from '../src/screens/SalonsScreen';

type Control = {
  children?: ReactNode;
  accessibilityLabel?: string;
  accessibilityState?: { disabled?: boolean };
  style?: StyleProp<ViewStyle>;
  onPress?: () => Promise<void>;
};
const controls = new Set<Control>();
function control(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return props.children;
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => ({ width: 320, height: 568, fontScale: 2, scale: 1 }),
  Pressable: control,
  View: control,
  Modal: control,
  KeyboardAvoidingView: control,
  ScrollView: control,
  Text: () => null,
}));

const order = {
  id: 'one',
  name: 'Anna',
  status: 'new',
  currency: 'PLN',
  totalGrosze: 2500,
  items: [{ name: 'Maska', quantity: 2 }],
};
const salon = (locationId: string) =>
  ({ orgId: 'org', locationId, role: 'owner', currency: 'PLN' }) as SalonChoice;

it('rejects the whole batch for an unknown status and caches only the successful retry', async () => {
  const shippingOrders = vi
    .fn()
    .mockResolvedValueOnce({ orders: [order, { ...order, id: 'two', status: 'unknown' }] })
    .mockResolvedValueOnce({ orders: [] });
  const api = { shippingOrders } as unknown as BusinessApi;
  const shop = salon('a');
  const read = () => readShipping(api, shop, new AbortController().signal);
  await expect(read()).rejects.toThrow('Invalid shipping orders');
  await expect(read()).resolves.toEqual([]);
  await expect(read()).resolves.toEqual([]);
  expect(shippingOrders).toHaveBeenCalledTimes(2);
});

it('groups phone-less pickups by normalized email across the year boundary', () => {
  function pickup(id: string, date: string, email?: string): WaitingOrder {
    return {
      kind: 'pickup',
      id,
      date,
      time: '12:00',
      currency: 'PLN',
      row: { ...order, id, email } as ShippingOrder,
    };
  }
  const old = pickup('old', '2026-12-31', ' Anna@example.com ');
  const future = pickup('future', '2027-01-02', 'anna@example.com');
  const current = pickup('current', '2027-01-01', 'ANNA@example.com');
  const other = pickup('other', '2027-01-02', 'other@example.com');
  const anonymous = pickup('anonymous', '2026-12-30');
  const sections = groupOrders([future, other, old, anonymous, current], '2027-01-01');
  expect(sections.today.map((group) => group.orders)).toEqual([[current, old, future]]);
  expect(sections.earlier.map((group) => group.orders)).toEqual([[anonymous]]);
  expect(sections.later.map((group) => group.orders)).toEqual([[other]]);
});

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
describe('shop count and handover', () => {
  let root: ReturnType<typeof createRoot>;
  beforeEach(() => {
    vi.stubGlobal('React', React);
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

  it('counts open statuses once per order and ignores the previous salon’s late shipment', async () => {
    let finish!: (value: { orders: (typeof order)[] }) => void;
    const pending = new Promise<{ orders: (typeof order)[] }>((resolve) => {
      finish = resolve;
    });
    const orders = ['new', 'accepted', 'shipped', 'delivered', 'cancelled'].map((status) => ({
      ...order,
      id: status,
      status,
    }));
    const shippingOrders = vi
      .fn()
      .mockReturnValueOnce(pending)
      .mockResolvedValueOnce({ orders })
      .mockResolvedValueOnce({ orders: [] });
    const shopOrders = vi
      .fn()
      .mockResolvedValueOnce({ orders: [] })
      .mockResolvedValueOnce({ orders: [], openCount: 2 })
      .mockResolvedValueOnce({ orders: [] });
    const api = { shippingOrders, shopOrders } as unknown as BusinessApi;
    let count: number | undefined;
    function Tile({ shop }: { shop: SalonChoice }) {
      const value = useOrderCount(api, shop, true);
      useLayoutEffect(() => {
        count = value;
      }, [value]);
      return null;
    }
    const show = (id: string) =>
      act(async () => root.render(createElement(Tile, { shop: salon(id) })));
    await show('a');
    expect(count).toBeUndefined();
    await show('b');
    expect(shippingOrders.mock.calls[0]![2].aborted).toBe(true);
    expect(count).toBe(5);
    await act(async () => finish({ orders: [order] }));
    expect(count).toBe(5);
    await show('empty');
    expect(count).toBe(0);
  });

  it('blocks partial contents, then announces the corrected order and accepts only one rapid handover at 320px and 200%', async () => {
    const t = DICTIONARIES.pl;
    const o = t.businessMenu.orders;
    const onHand = vi.fn();
    const props = {
      api: {} as BusinessApi,
      salon: salon('a'),
      t,
      busy: false,
      onClose: vi.fn(),
      onHand,
      client: 'Anna',
      amount: '25 zł',
      when: '12:00',
    };
    const show = (items: typeof order.items) =>
      act(() => root.render(createElement(HandoverSheet, { ...props, items })));
    const find = (label: string) => [...controls].find((c) => c.accessibilityLabel === label);
    show([...order.items, { name: ' ', quantity: 1 }]);
    expect(find(o.confirmHand)?.accessibilityState?.disabled).toBe(true);
    expect(find('Maska · ' + fill(o.quantity, { n: '2' }))).toBeUndefined();
    await act(async () => {
      await find(o.confirmHand)!.onPress!();
    });
    expect(onHand).not.toHaveBeenCalled();
    show(order.items);
    const product = find('Maska · ' + fill(o.quantity, { n: '2' }));
    expect(StyleSheet.flatten(product?.style)).toMatchObject({
      flexDirection: 'column',
      alignItems: 'stretch',
    });
    expect(find(o.pickup + ' · 12:00')).toBeDefined();
    expect(find(o.pays + ' · 25 zł')).toBeDefined();
    const press = find(o.confirmHand)!.onPress!;
    await act(async () => {
      await Promise.all([press(), press()]);
    });
    expect(onHand).toHaveBeenCalledTimes(1);
  });
});
