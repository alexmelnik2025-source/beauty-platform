import React, { act, createElement, type ReactNode } from 'react';
import { type PressableProps, type TextProps, type TextInputProps } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BusinessApi } from '../src/api';
import { pl } from '../src/locales/pl';
import type { SalonChoice } from '../src/screens/SalonsScreen';
import { simpleShopWords } from '../src/screens/simpleShopWords';
import { ShopOrdersScreen } from '../src/screens/ShopOrdersScreen';

const buttons = new Set<PressableProps>();
const texts = new Set<TextProps>();
const inputs = new Set<TextInputProps>();
vi.mock('../src/screens/PickupSearch', () => ({ PickupSearch: () => null }));
vi.mock('../src/screens/ToHandSection', () => ({ invalidateVisitReservations: vi.fn() }));
vi.mock('../src/screens/ProductSalesSection', () => ({ invalidateSaleStock: vi.fn() }));
vi.mock('react-native', async () => {
  function useCapture<T>(mounted: Set<T>, props: T) {
    React.useLayoutEffect(() => {
      mounted.add(props);
      return () => {
        mounted.delete(props);
      };
    }, [mounted, props]);
    return null;
  }
  const children = ({ children }: { children?: ReactNode }) => children;
  return {
    ...(await vi.importActual<object>('react-native-web')),
    useWindowDimensions: () => ({ width: 320, height: 568, fontScale: 2, scale: 1 }),
    ScrollView: children,
    Modal: children,
    KeyboardAvoidingView: children,
    View: children,
    Text: (props: TextProps) => useCapture(texts, props),
    TextInput: (props: TextInputProps) => useCapture(inputs, props),
    Pressable: (props: PressableProps) => {
      useCapture(buttons, props);
      return props.accessibilityLabel === pl.shop.back ? props.children : null;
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

const s = pl.shipping;
const o = pl.businessMenu.orders;
const street = 'Aleja ' + 'Bardzo długa '.repeat(12) + '42/7';
const order = {
  id: 'ab123456',
  name: 'Ewa',
  street: '  ' + street + ' ',
  postalCode: null,
  city: ' Warszawa ',
  country: 'PL',
  status: 'accepted',
  items: [{ name: 'Maska', quantity: 1 }],
  currency: 'PLN',
  totalGrosze: 2600,
};
const action = { status: 'shipped', carrier: 'dpd', trackingNumber: 'AB123' };
const shipped = { ...order, ...action };

function setup() {
  const salon = { orgId: 'org', locationId: 'loc', role: 'owner' } as SalonChoice;
  const shippingOrders = vi.fn().mockResolvedValue({ orders: [order] });
  const updateShippingOrder = vi.fn().mockResolvedValue(shipped);
  const shopOrders = vi.fn().mockResolvedValue({ orders: [], openCount: 0, currency: 'PLN' });
  const orderReturns = async () => ({ orders: [] });
  const api = {
    shippingOrders,
    updateShippingOrder,
    shopOrders,
    orderReturns,
  } as unknown as BusinessApi;
  const mount = () =>
    act(async () =>
      root.render(
        createElement(ShopOrdersScreen, { api, salon, t: pl, locale: 'pl', onBack: vi.fn() }),
      ),
    );
  return { mount, shippingOrders, updateShippingOrder, shopOrders };
}
function text(value: string) {
  return [...texts].find((p) => p.children === value);
}
function button(label: string) {
  return [...buttons].find((p) => p.accessibilityLabel === label);
}
async function press(label: string, twice = false) {
  const control = button(label);
  expect(control?.accessibilityRole, label).toBe('button');
  expect(control?.disabled).toBeFalsy();
  await act(async () => {
    control!.onPress!({} as never);
    if (twice) control!.onPress!({} as never);
  });
}
function tracking() {
  return [...inputs].find((p) => p.accessibilityLabel === s.tracking);
}
async function openForm() {
  const back = text('‹ ' + pl.shop.title);
  act(() => back!.onLayout!({ nativeEvent: { layout: { width: 288, height: 36 } } } as never));
  const card = [...buttons].find((p) => p.accessibilityLabel?.includes('#AB123456'));
  expect(card?.accessibilityLabel).toContain('Ewa · Maska');
  await press(card!.accessibilityLabel!);
  await press(s.ship);
  await press('DPD');
}

it('announces an empty list only after retrying a malformed shipment and refreshes both sources', async () => {
  const { mount, shippingOrders, shopOrders } = setup();
  shippingOrders
    .mockResolvedValueOnce({ orders: [{ ...order, items: [null] }] })
    .mockResolvedValueOnce({ orders: [] });
  await mount();
  expect(text(o.emptyOpen)).toBeUndefined();
  await press(pl.retry);
  expect(text(o.emptyOpen)).toMatchObject({ role: 'status', accessibilityLiveRegion: 'polite' });
  expect(shopOrders).toHaveBeenCalledTimes(1);
  await press(pl.day.refresh);
  expect(shopOrders).toHaveBeenCalledTimes(2);
  expect(shippingOrders).toHaveBeenCalledTimes(3);
  expect(text(o.emptyOpen)).toBeUndefined();
  expect(text(simpleShopWords.pl.courier)).toBeDefined();
});

it('keeps the full address and labels the multiline tracking field and shipment at 320px and 200%', async () => {
  const { mount, updateShippingOrder } = setup();
  await mount();
  await openForm();
  const address = street + ' Warszawa PL';
  expect(text(address)?.accessibilityLabel).toBe(s.title + ' · ' + address);
  expect(text(address)?.numberOfLines).toBeUndefined();
  expect(tracking()).toMatchObject({ multiline: true, numberOfLines: 3 });
  act(() => tracking()!.onChangeText!('  \r\n '));
  await press(s.ship);
  expect(updateShippingOrder).not.toHaveBeenCalled();
  expect(tracking()).toMatchObject({ 'aria-invalid': true, accessibilityHint: s.missingTracking });
  act(() => tracking()!.onChangeText!(' AB\r\n123 '));
  expect(tracking()).toMatchObject({ 'aria-invalid': false });
  await press(s.ship, true);
  expect(updateShippingOrder).toHaveBeenCalledTimes(1);
  expect(updateShippingOrder).toHaveBeenCalledWith('org', 'loc', order.id, action);
  expect(text('DPD\nAB123')?.accessibilityLabel).toBe(
    [s.carrier, 'DPD', s.tracking, 'AB123'].join(' · '),
  );
  expect(button(s.deliver)).toBeDefined();
});

it.each([true, false])(
  'locks the draft after failed verification and reconciles on retry (saved: %s)',
  async (saved) => {
    const { mount, shippingOrders, updateShippingOrder } = setup();
    shippingOrders
      .mockResolvedValueOnce({ orders: [order] })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ orders: [saved ? shipped : order] });
    updateShippingOrder.mockResolvedValueOnce({ ...shipped, trackingNumber: null });
    await mount();
    await openForm();
    act(() => tracking()!.onChangeText!('AB123'));
    await press(s.ship, true);
    expect(updateShippingOrder).toHaveBeenCalledTimes(1);
    expect(shippingOrders).toHaveBeenCalledTimes(2);
    expect(tracking()).toMatchObject({ editable: false, value: 'AB123' });
    expect(button(s.ship)?.disabled).toBe(true);
    await press(pl.retry);
    expect(shippingOrders).toHaveBeenCalledTimes(3);
    if (!saved) {
      expect(tracking()).toMatchObject({ editable: true, value: 'AB123' });
      await press(s.ship, true);
      expect(updateShippingOrder).toHaveBeenLastCalledWith('org', 'loc', order.id, action);
    }
    expect(updateShippingOrder).toHaveBeenCalledTimes(saved ? 1 : 2);
    expect(tracking()).toBeUndefined();
    expect(button(s.deliver)).toBeDefined();
  },
);

it('discards a late verification after leaving and reopening an order', async () => {
  const { mount, shippingOrders, updateShippingOrder } = setup();
  let resolve!: (value: object) => void;
  shippingOrders
    .mockResolvedValueOnce({ orders: [order] })
    .mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    )
    .mockResolvedValue({ orders: [shipped] });
  updateShippingOrder.mockRejectedValueOnce(new Error('offline'));
  await mount();
  await openForm();
  act(() => tracking()!.onChangeText!('AB123'));
  await press(s.ship);
  const signal = shippingOrders.mock.calls[1]![2] as AbortSignal;
  await act(async () => root.render(null));
  expect(signal.aborted).toBe(true);
  await mount();
  await act(async () => resolve({ orders: [order] }));
  const card = [...buttons].find((p) => p.accessibilityLabel?.includes('#AB123456'));
  expect(card?.accessibilityLabel).toContain(s.deliver);
  expect(updateShippingOrder).toHaveBeenCalledTimes(1);
});
