import { act, createElement as h, useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { StyleSheet, type PressableProps, type TextProps, type ViewProps } from 'react-native';
import { afterEach, expect, it, vi } from 'vitest';
import { basketParts } from '../src/locales/basketParts';
import { useEnlargedText } from '../src/screens/market/CourierField';
import { createDock, DockArea, DockContext } from '../src/screens/market/dock';
import { OrderSummary } from '../src/screens/market/OrderSummary';
import type { SellerOrder } from '../src/shop';

const dimensions = { width: 320, height: 568, fontScale: 1 };
const texts = new Set<TextProps>();
const buttons = new Set<PressableProps>();
const views = new Set<ViewProps>();

function useMounted<T>(items: Set<T>, props: T) {
  useLayoutEffect(() => {
    items.add(props);
    return () => {
      items.delete(props);
    };
  }, [items, props]);
}

vi.mock('react-native', async () => ({
  ...(await vi.importActual<typeof import('react-native')>('react-native-web')),
  useWindowDimensions: () => dimensions,
  View: (props: ViewProps) => {
    useMounted(views, props);
    return props.children;
  },
  Text: (props: TextProps) => {
    useMounted(texts, props);
    return null;
  },
  Pressable: (props: PressableProps) => {
    useMounted(buttons, props);
    return props.children;
  },
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

const order: SellerOrder = {
  offer: {
    productId: 'item',
    available: true,
    priceGrosze: 2500,
    currency: 'PLN',
    salon: { name: 'Studio', slug: 'studio', city: '', addressLine: '' },
    fulfillment: ['shipping'],
    shippingPriceGrosze: 500,
    freeShippingFromGrosze: null,
  },
  items: [{ productId: 'item', quantity: 1 }],
  checkoutItems: [{ productId: 'item', quantity: 1 }],
  deliveryItems: [{ productId: 'item', quantity: 1, expectedPriceGrosze: 2500 }],
  subtotal: 2500,
  courier: true,
  fee: 500,
};

it('moves one checkout action and its address alert inline at 200% and back after correction', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  const root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as Element,
  );
  const dock = createDock();
  const notice = 'Łąkowa '.repeat(60) + '12/5';
  const label = basketParts.pl.order;
  const submit = vi.fn();

  function Checkout({ invalid }: { invalid: boolean }) {
    const enlarged = useEnlargedText();
    return h(
      DockContext,
      { value: enlarged ? null : dock },
      h(OrderSummary, {
        order,
        locale: 'pl',
        delivery: true,
        label,
        disabled: invalid,
        notice: invalid ? notice : undefined,
        submit,
      }),
      h(DockArea, { dock }),
    );
  }
  const draw = (fontScale: number, invalid: boolean) =>
    act(async () => {
      dimensions.fontScale = fontScale;
      root.render(h(Checkout, { invalid }));
    });
  try {
    await draw(1, true);
    expect(dock.snapshot()).not.toBeNull();
    await draw(2, true);
    const panel = [...views].find((view) => !view.accessible);
    expect(StyleSheet.flatten(panel?.style)).toMatchObject({
      paddingHorizontal: 0,
      paddingBottom: 0,
    });
    for (const view of views) {
      const style = StyleSheet.flatten(view.style);
      expect(style?.height).toBeUndefined();
      expect(style?.minWidth ?? 0).toBeLessThanOrEqual(dimensions.width);
    }
    expect(dock.snapshot()).toBeNull();
    expect([...buttons]).toEqual([
      expect.objectContaining({ accessibilityLabel: label, disabled: true }),
    ]);
    const alerts = [...texts].filter((text) => text.role === 'alert');
    expect(alerts.map((text) => text.children)).toEqual([notice]);
    for (const text of texts) {
      expect(text.numberOfLines).toBeUndefined();
      expect(text.allowFontScaling).not.toBe(false);
    }
    await draw(2, false);
    expect([...texts].some((text) => text.role === 'alert')).toBe(false);
    await draw(1, false);
    expect(dock.snapshot()).not.toBeNull();
    expect([...buttons]).toEqual([expect.objectContaining({ disabled: false, onPress: submit })]);
  } finally {
    await act(async () => root.unmount());
  }
  expect(dock.snapshot()).toBeNull();
  expect(buttons.size).toBe(0);
});
