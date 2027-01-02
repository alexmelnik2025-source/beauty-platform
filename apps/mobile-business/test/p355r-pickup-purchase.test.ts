import React, { act, createElement, type ReactNode } from 'react';
import type { PressableProps, TextInputProps } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BusinessApi } from '../src/api';
import { pl } from '../src/locales/pl';
import type { SalonChoice } from '../src/screens/SalonsScreen';
import { ShopOrdersScreen, shippingCache } from '../src/screens/ShopOrdersScreen';

import { pickupDesk } from '../src/pickupWords';
import { pickupQuantity } from '../src/screens/pickupQuantity';
import { PurchaseVat } from '../src/screens/ProductPurchase';
import { productFields, serialize } from '../src/screens/productFormModel';
import { formWords } from '../src/screens/productFormWords';

const buttons = new Map<string, PressableProps>();
const fields = new Map<string, TextInputProps>();
let preview: ReactNode;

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
    Platform: { OS: 'android', select: ({ default: fallback }: { default: unknown }) => fallback },
    View: children,
    Text: (props: { testID?: string; children?: ReactNode }) => {
      React.useLayoutEffect(() => {
        if (props.testID !== 'purchase-net') return;
        preview = props.children;
        return () => {
          preview = undefined;
        };
      }, [props]);
      return null;
    },
    TextInput: (props: TextInputProps) => {
      capture(fields, props);
      return null;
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

const order = {
  id: 'ab123456-one',
  name: 'Ewa',
  status: 'accepted',
  currency: 'PLN',
  pickupAt: '2027-01-03T11:00:00Z',
  totalGrosze: 2600,
  items: [{ name: 'Maska', quantity: 2 }],
};
const labels = pl.businessMenu.orders;
const search = () => fields.get(labels.search)!;
const card = () => [...buttons.keys()].find((label) => label.includes(order.name));
async function press(label: string, twice = false) {
  const button = buttons.get(label)!;
  expect(button.disabled).toBeFalsy();
  await act(async () => {
    button.onPress!({} as never);
    if (twice) button.onPress!({} as never);
  });
}

async function handOver() {
  const salon = { orgId: 'org', locationId: 'loc', role: 'owner' } as SalonChoice;
  const shippingOrders = vi.fn().mockResolvedValue({ orders: [order] });
  const reply = Promise.withResolvers<unknown>();
  const updateShippingOrder = vi.fn(() => reply.promise);
  const api = {
    shippingOrders,
    updateShippingOrder,
    shopOrders: async () => ({ orders: [], openCount: 0, currency: 'PLN' }),
    orderReturns: async () => ({ orders: [] }),
  } as unknown as BusinessApi;
  await act(async () =>
    root.render(
      createElement(ShopOrdersScreen, { api, salon, t: pl, locale: 'pl', onBack: vi.fn() }),
    ),
  );
  await act(async () => search().onChangeText!('FFFFFFFF'));
  expect(search().accessibilityHint).toBe(pickupDesk.pl.missing);
  expect(card()).toBeUndefined();
  await act(async () => search().onChangeText!(' #ab12 3456 '));
  expect(search().value).toBe('AB123456');
  expect(search().accessibilityHint).toBeUndefined();
  await press(card()!);
  expect(buttons.get(labels.confirmHand)?.disabled).toBe(true);
  await press(pl.visit.paymentMethods.cash);
  await press(labels.confirmHand, true);
  expect(updateShippingOrder).toHaveBeenCalledExactlyOnceWith('org', 'loc', order.id, {
    status: 'delivered',
    pickupPaymentMethod: 'cash',
  });
  return { salon, shippingOrders, reply };
}

it.each([0, 1.5])(
  'rechecks an inconsistent pickup reply of %s pieces after correcting the ticket',
  async (quantity) => {
    const { salon, shippingOrders, reply } = await handOver();
    const reads = shippingOrders.mock.calls.length;
    await act(async () =>
      reply.resolve({ ...order, status: 'delivered', items: [{ name: 'Maska', quantity }] }),
    );
    expect(shippingOrders).toHaveBeenCalledTimes(reads + 1);
    expect(shippingCache.peek(salon, 'org/loc')).toEqual([order]);
  },
);

it('uses the refreshed order when a handover reply exceeds the ordered quantity', async () => {
  const { salon, reply } = await handOver();
  await act(async () =>
    reply.resolve({ ...order, status: 'delivered', items: [{ name: 'Maska', quantity: 3 }] }),
  );
  await press(pl.day.refresh);
  expect(shippingCache.peek(salon, 'org/loc')).toEqual([order]);
  expect(card()).toBeDefined();
});

it('keeps the salon total separate from one pickup when another reservation is released', () => {
  const reserved = [
    { productId: 'mask', quantity: order.items[0]!.quantity },
    { productId: 'gel', quantity: 1 },
  ];
  expect(pickupQuantity(reserved)).toBe(3);
  reserved[1]!.quantity = 0;
  expect(pickupQuantity(reserved)).toBe(2);
  reserved[0]!.quantity = 0;
  expect(pickupQuantity(reserved)).toBe(0);
});

it('updates the net preview and saved cost together after a double press and decimal correction', async () => {
  const vat = 7.5;
  const label = formWords.pl.costHasVat;
  function Purchase({ cost }: { cost: string }) {
    const [hasVat, setHasVat] = React.useState(false);
    return React.createElement(PurchaseVat, {
      locale: 'pl',
      vat,
      cost,
      hasVat,
      onChange: setHasVat,
      money: String,
    });
  }
  const render = (cost: string) =>
    act(async () => root.render(React.createElement(Purchase, { cost })));
  await render('10,75');
  await press(label, true);
  expect(buttons.get(label)?.accessibilityState?.checked).toBe(true);
  function check(cost: string, expected: number) {
    const amount = React.Children.toArray(preview).find(React.isValidElement);
    expect(amount?.props).toMatchObject({ children: String(expected) });
    const saved = serialize({ ...productFields(), cost, costHasVat: true }, 'draft', vat);
    expect(saved.purchasePriceGrosze).toBe(expected);
  }
  check('10,75', 1000);
  await render('10,755');
  expect(preview).toBeUndefined();
  await render('10.76');
  check('10.76', 1001);
  await press(label);
  expect(preview).toBeUndefined();
  expect(buttons.get(label)?.accessibilityState?.checked).toBe(false);
});
