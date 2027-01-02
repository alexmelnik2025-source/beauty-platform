import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DICTIONARIES } from '../src/i18n';
import { SalonShop } from '../src/screens/SalonShop';

type Children = { children: ReactNode };
const { card, text, button } = vi.hoisted(() => ({
  card: vi.fn(
    (
      props: Children & {
        accessibilityLabel: string;
        onPress: () => void;
        style: (state: { pressed: boolean }) => object[];
      },
    ) => props.children,
  ),
  text: vi.fn((_props: Children & { numberOfLines?: number; ellipsizeMode?: string }) => null),
  button: vi.fn(() => null),
}));

vi.mock('react-native', async () => ({
  ...(await vi.importActual('react-native-web')),
  useWindowDimensions: () => ({ width: 320, fontScale: 1 }),
  View: ({ children }: Children) => children,
  Text: text,
}));
vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));
vi.mock('../src/ui', () => ({
  colors: {},
  useProductSurface: () => ({}),
  Pressable: card,
  Button: button,
}));

const t = DICTIONARIES.pl;
const product = {
  id: 'sample',
  name: 'Sample',
  brand: null,
  category: null,
  description: null,
  catalogProductId: null,
  photoId: null,
  available: true,
  priceGrosze: 0,
};
let root: Root;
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
    }) as unknown as HTMLElement,
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

async function renderShop(products: (typeof product)[]) {
  vi.clearAllMocks();
  const onOpen = vi.fn();
  await act(async () =>
    root.render(
      createElement(SalonShop, {
        t,
        locale: 'pl',
        shop: { currency: 'PLN', fulfillment: [], products },
        onOpen,
      }),
    ),
  );
  return { onOpen, labels: text.mock.calls.map(([props]) => props.children) };
}

it('limits a long name to two lines at 320 px but reads the full name and zero price', async () => {
  const name = 'Conditioner '.repeat(40) + '50 ml';
  const { labels } = await renderShop([{ ...product, name }]);
  const first = card.mock.calls[0]![0];
  expect(Object.assign({}, ...first.style({ pressed: false })).width).toBe('48%');
  expect(text.mock.calls.find(([props]) => props.children === name)?.[0]).toMatchObject({
    numberOfLines: 2,
    ellipsizeMode: 'tail',
  });
  expect(labels).toContain('0 zł');
  expect(labels).not.toContain(t.shop.soldOut);
  expect(first.accessibilityLabel).toBe(name + ', 0 zł');
});

it('updates the last free item when it sells out and clears the shop when removed', async () => {
  await renderShop([product]);
  const { labels, onOpen } = await renderShop([{ ...product, available: false }]);
  expect(labels).toEqual([product.name, '0 zł', t.shop.soldOut]);
  const sold = card.mock.calls[0]![0];
  expect(sold.accessibilityLabel).toBe([product.name, '0 zł', t.shop.soldOut].join(', '));
  sold.onPress();
  expect(onOpen).toHaveBeenCalledWith(product.id);

  const empty = await renderShop([]);
  expect(empty.labels).toEqual([]);
  expect(card).not.toHaveBeenCalled();
  expect(button).not.toHaveBeenCalled();
});
