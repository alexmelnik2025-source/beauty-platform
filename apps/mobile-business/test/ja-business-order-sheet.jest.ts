import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, createElement as h, useLayoutEffect, type ReactNode } from 'react';
import type { BusinessApi, ShippingOrder } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { OfflineError } from '../src/network';
import { pickupDesk } from '../src/pickupWords';
import { OrderCard } from '../src/screens/OrderCard';
import { HandoverSheet, OrderSheet } from '../src/screens/OrderSheet';
import { PickupSearch } from '../src/screens/PickupSearch';
import type { SalonChoice } from '../src/screens/SalonsScreen';
import { OrdersBusy, ShippingOrderRow } from '../src/screens/ShippingOrderRow';

type Control = {
  children?: ReactNode;
  role?: string;
  accessibilityRole?: string;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  accessibilityState?: { disabled?: boolean };
  disabled?: boolean;
  onPress?: () => void | Promise<void>;
  onChangeText?: (text: string) => void;
  onRequestClose?: () => void;
};
const mounted = new Set<Control>();
function mockControl(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return props.children;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  Platform: { OS: 'android', select: ({ default: value }: { default: unknown }) => value },
  useWindowDimensions: () => ({ fontScale: 1 }),
  View: mockControl,
  Modal: mockControl,
  KeyboardAvoidingView: mockControl,
  ScrollView: mockControl,
  Pressable: mockControl,
  TextInput: mockControl,
  Text: (props: Control) => {
    mockControl(props);
    return null;
  },
}));
jest.mock('../src/screens/HistoryScreen', () => ({ SalonReadCache: class {} }));
const { createRoot } = jest.requireActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  root = createRoot({
    nodeType: 11,
    addEventListener: () => {},
    ownerDocument: { addEventListener: () => {} },
  });
});
afterEach(() => {
  act(() => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

function render(node: ReactNode) {
  act(() => root.render(node));
}
function button(label: string) {
  const matches = [...mounted].filter(
    (c) => c.accessibilityRole === 'button' && c.accessibilityLabel === label,
  );
  expect(matches).toHaveLength(1);
  return matches[0]!;
}
async function press(label: string) {
  const control = button(label);
  expect(control.disabled).toBeFalsy();
  await act(async () => {
    await control.onPress!();
  });
}
function texts(role?: string) {
  return [...mounted]
    .filter((c) => !role || c.role === role || c.accessibilityRole === role)
    .map((c) => (Array.isArray(c.children) ? c.children.join('') : c.children));
}
const salon = { orgId: 'org', locationId: 'salon' } as SalonChoice;
const items = [{ name: 'Balm', quantity: 2 }];
const client = 'Anna';
describe.each(['pl', 'en', 'uk', 'ru'] as const)('salon orders (%s)', (locale) => {
  const t = DICTIONARIES[locale];
  const o = t.businessMenu.orders;
  const s = t.shipping;
  it('shows pickup details and locks handover and dismissal while saving', async () => {
    const onHand = jest.fn(),
      onClose = jest.fn(),
      onCancel = jest.fn();
    const sheet = (busy: boolean) =>
      h(HandoverSheet, {
        api: {} as BusinessApi,
        salon,
        t,
        busy,
        items,
        client,
        when: '16:15',
        amount: '40 PLN',
        onHand,
        onClose,
        onCancel,
      });
    render(sheet(false));
    expect(texts('header')).toEqual([o.handTitle]);
    expect(texts()).toEqual(
      expect.arrayContaining([
        o.pickup,
        '16:15',
        client,
        'Balm',
        fill(o.quantity, { n: '2' }),
        '40 PLN',
      ]),
    );
    expect(texts()).not.toContain(o.visit);
    await press(o.confirmHand);
    expect(onHand).toHaveBeenCalledTimes(1);
    render(sheet(true));
    expect(button(o.confirmHand).disabled).toBe(true);
    expect(button(s.back).disabled).toBe(true);
    act(() => {
      [...mounted].find((c) => c.onRequestClose)!.onRequestClose!();
    });
    expect(onClose).not.toHaveBeenCalled();
    render(sheet(false));
    await press(o.cancel);
    expect(onCancel).not.toHaveBeenCalled();
    expect(texts('alert')).toEqual([s.confirm]);
    await press(o.cancel);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
  it('verifies a failed courier update and retries the same order', async () => {
    const order = {
      id: 'courier',
      name: client,
      items,
      status: 'new',
      totalGrosze: 4000,
      currency: 'PLN',
      street: 'Polna 2',
      postalCode: '00-001',
      city: 'Warszawa',
      country: 'PL',
    } as ShippingOrder;
    const accepted: ShippingOrder = { ...order, status: 'accepted' };
    const updateShippingOrder = jest
      .fn<BusinessApi['updateShippingOrder']>()
      .mockRejectedValueOnce(new OfflineError())
      .mockResolvedValueOnce(accepted);
    const api = { updateShippingOrder } as unknown as BusinessApi;
    const onChanged = jest.fn(),
      onVerify = jest.fn(),
      onBusyChange = jest.fn();
    const sheet = (row: ShippingOrder) =>
      h(OrderSheet, {
        title: s.title,
        back: s.back,
        busy: false,
        onClose: jest.fn(),
        children: h(ShippingOrderRow, {
          api,
          salon,
          t,
          locale,
          order: row,
          disabled: false,
          onChanged,
          onVerify,
          onBusyChange,
        }),
      });
    render(sheet(order));
    expect(texts('header')).toEqual([s.title]);
    expect(texts()).toEqual(
      expect.arrayContaining([s.new, 'Polna 2 00-001 Warszawa PL', 'Balm', client]),
    );
    expect(texts()).not.toContain(o.pickup);
    await press(s.accept);
    expect(texts('alert')).toEqual(['! ' + t.error.network]);
    expect(onVerify).toHaveBeenCalledTimes(1);
    expect(onChanged).not.toHaveBeenCalled();
    await press(s.accept);
    const request = ['org', 'salon', 'courier', { status: 'accepted' }];
    expect(updateShippingOrder.mock.calls).toEqual([request, request]);
    expect(onBusyChange.mock.calls).toEqual([[true], [false], [true], [false]]);
    expect(onChanged.mock.calls).toEqual([[accepted]]);
    expect(texts('alert')).toEqual([]);
    render(sheet(accepted));
    expect(texts()).toContain(s.accepted);
    expect(button(s.ship).disabled).toBeFalsy();
  });
  it('exposes the card action, busy state and completed summary', async () => {
    const onPress = jest.fn();
    const label = client + ' · ' + o.pickup;
    const card = (busy: boolean, finished?: string) =>
      h(
        OrdersBusy.Provider,
        { value: busy },
        h(OrderCard, {
          api: {} as BusinessApi,
          client,
          product: 'Balm',
          detail: '16:15',
          label,
          onPress,
          action: o.confirmHand,
          finished,
        }),
      );
    render(card(false));
    expect(texts()).toContain(o.confirmHand);
    await press(label);
    expect(onPress).toHaveBeenCalledTimes(1);
    render(card(true));
    expect(button(label)).toMatchObject({ disabled: true, accessibilityState: { disabled: true } });
    render(card(false, o.handed));
    expect(texts()).toEqual(expect.arrayContaining(['Balm · 16:15', o.handed]));
    expect(texts()).not.toContain(o.confirmHand);
  });
  it('distinguishes empty, unmatched and handed tickets and clears the search', async () => {
    const change = jest.fn();
    const search = (value: string, hasMatches = false) =>
      h(PickupSearch, {
        locale,
        value,
        change,
        orders: [
          {
            id: 'abcdef12-01',
            pickupAt: '2026-12-25T15:15:00Z',
            status: 'delivered',
          } as ShippingOrder,
        ],
        disabled: false,
        close: s.back,
        hasMatches,
        canScan: false,
      });
    const field = () =>
      [...mounted].find((c) => c.onChangeText && c.accessibilityLabel === o.search)!;
    render(search(''));
    expect(field().accessibilityHint).toBeUndefined();
    expect(texts('alert')).toEqual([]);
    act(() => field().onChangeText!('#dead beef'));
    expect(change).toHaveBeenCalledWith('DEADBEEF');
    render(search('DEADBEEF'));
    expect(field().accessibilityHint).toBe(pickupDesk[locale].missing);
    expect(texts('alert')).toEqual(['! ' + pickupDesk[locale].missing]);
    await press(s.back);
    expect(change).toHaveBeenLastCalledWith('');
    render(search(''));
    expect(texts('alert')).toEqual([]);
    render(search('ABCDEF12', true));
    expect(field().accessibilityHint).toBe(o.handed);
    expect(texts('alert')).toEqual(['! ' + o.handed]);
  });
});
