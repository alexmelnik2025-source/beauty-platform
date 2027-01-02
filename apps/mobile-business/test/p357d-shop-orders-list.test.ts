import React, { act, createElement, isValidElement, type ReactNode } from 'react';
import type { PressableProps, TextProps } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BusinessApi } from '../src/api';
import { pl } from '../src/locales/pl';
import { ShopOrdersScreen } from '../src/screens/ShopOrdersScreen';
import { simpleShopWords } from '../src/screens/simpleShopWords';

const { buttons, texts } = vi.hoisted(() => ({
  buttons: new Set<PressableProps>(),
  texts: new Set<TextProps>(),
}));
vi.mock('../src/screens/PickupSearch', () => ({ PickupSearch: () => null }));
vi.mock('../src/screens/ToHandSection', () => ({ invalidateVisitReservations: vi.fn() }));
vi.mock('../src/screens/ProductSalesSection', () => ({ invalidateSaleStock: vi.fn() }));
vi.mock('react-native', async () => {
  function capture<T>(mounted: Set<T>) {
    return function Capture(props: T) {
      React.useLayoutEffect(() => {
        mounted.add(props);
        return () => {
          mounted.delete(props);
        };
      }, [props]);
      return null;
    };
  }
  const children = ({ children }: { children?: ReactNode }) => children;
  return {
    ...(await vi.importActual<object>('react-native-web')),
    useWindowDimensions: () => ({ width: 375, height: 812, fontScale: 1, scale: 1 }),
    ScrollView: children,
    Modal: children,
    KeyboardAvoidingView: children,
    View: children,
    Text: capture(texts),
    Pressable: capture(buttons),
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

const words = simpleShopWords.pl;
const o = pl.businessMenu.orders;
const s = pl.shipping;
const empty = { currency: 'PLN', orders: [] };

async function mount(
  shopOrders: ReturnType<typeof vi.fn>,
  shippingOrders: ReturnType<typeof vi.fn>,
) {
  const api = {
    shopOrders,
    shippingOrders,
    orderReturns: async () => ({ orders: [] }),
  } as unknown as BusinessApi;
  const salon = {
    orgId: 'org',
    locationId: 'loc',
    role: 'owner' as const,
    city: '',
    currency: 'PLN',
    orgName: 'Org',
    locationName: 'Salon',
  };
  await act(async () =>
    root.render(
      createElement(ShopOrdersScreen, { api, salon, t: pl, locale: 'pl', onBack: vi.fn() }),
    ),
  );
}

function text(value: string) {
  return [...texts].find((p) => p.children === value);
}
function button(label: string) {
  return [...buttons].find(
    (p) =>
      p.accessibilityLabel === label ||
      (isValidElement<TextProps>(p.children) && p.children.props.children === label),
  );
}
async function press(label: string) {
  const control = button(label);
  expect(control?.accessibilityRole, label).toBe('button');
  expect(control?.disabled).toBeFalsy();
  await act(async () => {
    control!.onPress!({} as never);
  });
}

it('keeps the latest empty result when the first open read arrives after a round trip through history', async () => {
  const first = Promise.withResolvers<unknown>();
  const shopOrders = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue(empty);
  await mount(shopOrders, vi.fn().mockResolvedValue({ orders: [] }));
  expect(text(o.emptyOpen)).toBeUndefined();
  await press(words.given);
  expect(text(o.emptyDone)).toMatchObject({ role: 'status', accessibilityLiveRegion: 'polite' });
  await press(words.waiting);
  expect(shopOrders.mock.calls.map((call) => call[2])).toEqual(['open', 'done', 'open']);
  expect(text(o.emptyOpen)).toBeDefined();
  await act(async () => {
    first.resolve({
      ...empty,
      orders: [
        {
          id: 'old',
          name: 'Gel',
          clientName: 'Jan',
          quantity: 1,
          totalGrosze: 1000,
          status: 'reserved',
        },
      ],
    });
  });
  expect(button(words.waiting)?.accessibilityState?.selected).toBe(true);
  expect(button(words.given)?.accessibilityState?.selected).toBe(false);
  expect(text(o.emptyOpen)).toMatchObject({ role: 'status', accessibilityLiveRegion: 'polite' });
  expect(text(o.emptyDone)).toBeUndefined();
  expect([...buttons].some((p) => p.accessibilityLabel?.includes('Jan'))).toBe(false);
});

it('retries an unknown delivery status in history and opens the correct addressless shipment by its accessible name', async () => {
  const delivery = {
    id: 'ab123456-1',
    name: 'Ewa',
    items: [{ name: 'Maska', quantity: 2 }],
    currency: 'PLN',
    totalGrosze: 2601,
    status: 'delivered',
    street: null,
    city: '  ',
    postalCode: null,
    country: '',
    trackingNumber: ' ZX42 ',
    carrier: null,
  };
  const other = { ...delivery, id: 'cd123456-2', street: 'Polna 5', trackingNumber: 'AB99' };
  const shippingOrders = vi
    .fn()
    .mockResolvedValueOnce({ orders: [other, { ...delivery, status: 'in_transit' }] })
    .mockResolvedValueOnce({ orders: [other, delivery] });
  const shopOrders = vi.fn().mockResolvedValue(empty);
  await mount(shopOrders, shippingOrders);
  await press(words.given);
  expect(text(o.emptyDone)).toBeUndefined();
  expect([...buttons].some((p) => p.accessibilityLabel?.includes('Ewa'))).toBe(false);
  await press(pl.retry);
  expect(shopOrders).toHaveBeenCalledTimes(2);
  expect(button(pl.retry)).toBeUndefined();
  const label = (code: string) =>
    [s.delivered, code, 'Ewa', 'Maska × 2', s.title, '26,01\u00a0zł'].join(' · ');
  expect(button(label('#CD123456'))).toBeDefined();
  await press(label('#AB123456'));
  expect(text('ZX42')?.accessibilityLabel).toBe(s.tracking + ' · ZX42');
  expect([...texts].filter((p) => p.accessibilityLabel?.startsWith(s.title + ' · '))).toHaveLength(
    0,
  );
  expect(text('Polna 5')).toBeUndefined();
  expect(button(s.deliver)).toBeUndefined();
  expect(button(s.cancel)).toBeUndefined();
});
