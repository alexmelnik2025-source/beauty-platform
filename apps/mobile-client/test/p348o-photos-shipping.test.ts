import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientApi, type ShippingOrder } from '../src/api';
import { pl as t } from '../src/locales/pl';
import { StaffPortfolio } from '../src/SalonPhotos';
import { ShippingOrders } from '../src/screens/ShippingOrders';

const width = 320;
const fontScale = 2;

// Keep only mounted controls, including memoized rows that skip a refresh.
type Props = {
  children?: ReactNode;
  label?: string;
  a11yLabel?: string;
  accessibilityLabel?: string;
  role?: string;
  horizontal?: boolean;
  style?: { width?: number };
  numberOfLines?: number;
  allowFontScaling?: boolean;
  maxFontSizeMultiplier?: number;
  onPress?: () => void;
  onError?: () => void;
  onLoad?: () => void;
};
const mounted = new Map<Props, string>();
function host(name: string, renderChildren = true) {
  return function Host(props: Props) {
    useLayoutEffect(() => {
      mounted.set(props, name);
      return () => {
        mounted.delete(props);
      };
    }, [props]);
    return renderChildren ? props.children : null;
  };
}
vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  StyleSheet: { create: (styles: unknown) => styles, absoluteFill: {} },
  View: host('View'),
  Modal: host('Modal'),
  ScrollView: host('ScrollView'),
  Text: host('Text', false),
  Image: host('Image', false),
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Card: host('Card'),
  Pressable: host('Pressable'),
  Button: host('Button', false),
  ErrorText: host('ErrorText', false),
}));

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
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
});

function nodes(name: string) {
  return [...mounted.keys()].filter((props) => mounted.get(props) === name);
}
function button(label: string) {
  return nodes('Button').find((props) => props.label === label);
}
async function press(label: string) {
  const action = button(label);
  expect(action?.onPress).toBeDefined();
  await act(async () => action!.onPress!());
}
function expectScalableText(value: string) {
  const text = nodes('Text').find((props) => props.children === value);
  expect(text).toBeDefined();
  expect(text?.allowFontScaling).not.toBe(false);
  expect(text?.numberOfLines ?? 0).toBe(0);
  expect(text?.maxFontSizeMultiplier || Infinity).toBeGreaterThanOrEqual(fontScale);
}

const work = { id: '1', url: '/photos/1', caption: 'Fale', serviceName: 'Styling' };
async function portfolio(photos: (typeof work)[]) {
  await act(async () =>
    root.render(
      createElement(StaffPortfolio, {
        staff: { displayName: 'Ola', portfolio: photos },
        t: t.salon,
      }),
    ),
  );
}

it.each([{ photos: [] }, { photos: [{ ...work, url: '/?missing' }] }])(
  'removes the viewer when no usable photos remain in %j',
  async ({ photos }) => {
    await portfolio([work]);
    await act(async () => nodes('Pressable')[0]!.onPress!());
    expect(nodes('Modal')).toHaveLength(1);
    await portfolio(photos);
    expect(mounted.size).toBe(0);
  },
);

it('recovers a failed thumbnail after reopening and loading the full photo', async () => {
  await portfolio([work]);
  await act(async () => nodes('Image')[0]!.onError!());
  expectScalableText(t.salon.photoUnavailable);
  const open = nodes('Pressable')[0]!;
  expect(open.accessibilityLabel).toBe('Ola, Fale, Styling, 1/1');
  await act(async () => open.onPress!());
  expect(nodes('Image')[0]?.accessibilityLabel).toBe('Fale');
  await act(async () => nodes('Image')[0]!.onError!());
  expectScalableText(t.salon.photoUnavailable);
  await press(t.salon.closePhoto);
  await act(async () => nodes('Pressable')[0]!.onPress!());
  await act(async () => nodes('Image')[0]!.onLoad!());
  await press(t.salon.closePhoto);
  expect(nodes('Image')).toHaveLength(1);
  expect(nodes('Text').some((p) => p.children === t.salon.photoUnavailable)).toBe(false);
});

it('allows scrolling beyond 320 px and keeps the full caption at 200% font scale', async () => {
  const caption = 'Bardzo długa nazwa '.repeat(8).trim();
  await portfolio(
    [1, 2, 3, 4].map((id) => ({ ...work, id: String(id), url: '/photos/' + id, caption })),
  );
  const tiles = nodes('Pressable');
  expect(tiles.reduce((sum, p) => sum + p.style!.width!, 0)).toBeGreaterThan(width);
  expect(tiles.every((p) => p.style!.width! <= width)).toBe(true);
  expect(nodes('ScrollView')[0]?.horizontal).toBe(true);
  expectScalableText(caption);
  expect(tiles[3]?.accessibilityLabel).toBe('Ola, ' + caption + ', Styling, 4/4');
});

const itemName = 'Szampon do włosów '.repeat(8).trim();
const order = {
  id: '1',
  status: 'shipped',
  items: [{ name: itemName, quantity: 2 }],
  totalGrosze: 2500,
  currency: 'PLN',
  carrier: 'inpost',
  trackingNumber: '12345',
} as ShippingOrder;

async function history() {
  const api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
  const load = vi.spyOn(api, 'shippingOrders');
  await act(async () => root.render(createElement(ShippingOrders, { api, t, locale: 'pl' })));
  return load;
}

it('keeps the empty status after a late response from a closed list', async () => {
  const late = Promise.withResolvers<{ orders: ShippingOrder[] }>();
  const load = (await history())
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce({ orders: [] });
  await press(t.shipping.orders);
  expectScalableText(t.loading);
  await press(t.shipping.orders);
  expect(load.mock.calls[0]?.[0]?.aborted).toBe(true);
  await press(t.shipping.orders);
  await act(async () => late.resolve({ orders: [order] }));
  expect(nodes('Text')).toMatchObject([{ role: 'status', children: t.shipping.empty }]);
  expect(nodes('Card')).toHaveLength(0);
  expect(button(t.visits.refresh)).toBeDefined();
});

it('retains the last good shipment on a partial refresh and clears it after a successful retry', async () => {
  const load = (await history())
    .mockResolvedValueOnce({ orders: [order] })
    .mockResolvedValueOnce({
      orders: [
        { ...order, id: '2', trackingNumber: '98765' },
        { ...order, items: [] },
      ],
    })
    .mockResolvedValueOnce({ orders: [] });
  await press(t.shipping.orders);
  expectScalableText(itemName + ' × 2');
  await act(async () => {
    const refresh = button(t.visits.refresh)!.onPress!;
    refresh();
    refresh();
  });
  expect(load).toHaveBeenCalledTimes(2);
  expect(nodes('ErrorText')[0]?.children).toBe(t.error.network);
  expect(nodes('Card')).toHaveLength(1);
  expect(button(t.shipping.tracking)?.a11yLabel).toBe(t.shipping.tracking + ': 12345');
  await press(t.retry);
  expect(nodes('ErrorText')).toHaveLength(0);
  expect(nodes('Card')).toHaveLength(0);
  expect(nodes('Text')).toMatchObject([{ role: 'status', children: t.shipping.empty }]);
});
