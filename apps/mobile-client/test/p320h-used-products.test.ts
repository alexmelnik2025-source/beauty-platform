import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Image, Text, View, StyleSheet } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientApi, type UsedProducts } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { UsedProductsCard } from '../src/screens/UsedProductsCard';
import { Button, ErrorText } from '../src/ui';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  View: vi.fn(({ children }: { children: ReactNode }) => children),
  Text: vi.fn(() => null),
  Image: vi.fn(() => null),
}));
vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));
vi.mock('../src/ui', () => ({
  Button: vi.fn(() => null),
  ErrorText: vi.fn(() => null),
  colors: {},
}));

let root: ReturnType<typeof createRoot>;
let api: ClientApi;
beforeEach(() => {
  vi.clearAllMocks();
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
  api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

const name = 'SuperLongStylingWax'.repeat(8);
const product = {
  id: 'wax',
  name,
  brand: null,
  photoId: null,
  available: true,
  reservedForNext: false,
  priceGrosze: 0,
};
const list: UsedProducts = {
  products: [product],
  currency: 'PLN',
  nextVisit: null,
  rebook: { serviceId: 'cut', staffId: 'anna' },
};
const locales = ['pl', 'en', 'uk', 'ru'] as const;
async function render(locale: (typeof locales)[number]) {
  await act(async () =>
    root.render(
      createElement(UsedProductsCard, {
        api,
        locale,
        t: DICTIONARIES[locale],
        visitId: 'past',
        onBookNext: vi.fn(),
      }),
    ),
  );
}
const texts = () => vi.mocked(Text).mock.calls.map(([props]) => props);
const buttons = () => vi.mocked(Button).mock.calls.map(([props]) => props);

it.each(locales)('announces an empty list without actions in %s', async (locale) => {
  vi.spyOn(api, 'usedProducts').mockResolvedValue({ ...list, products: [] });
  await render(locale);
  expect(texts()).toContainEqual(
    expect.objectContaining({
      role: 'status',
      accessibilityLiveRegion: 'polite',
      children: DICTIONARIES[locale].visitProducts.usedTitle + ': 0',
    }),
  );
  expect(Button).not.toHaveBeenCalled();
});

it.each(locales)(
  'keeps long names and actions readable at 320px and 200%% in %s',
  async (locale) => {
    const s = DICTIONARIES[locale].visitProducts;
    vi.spyOn(api, 'usedProducts').mockResolvedValue({
      ...list,
      products: [{ ...product, photoId: '   ', priceGrosze: undefined as unknown as number }],
    });
    await render(locale);
    expect(Image).not.toHaveBeenCalled();
    expect(texts().some((p) => Array.isArray(p.children) && p.children.includes('—'))).toBe(true);
    const title = texts().find((p) => p.role === 'heading')!;
    expect(title.accessibilityLabel).toBe(title.children + ' · ' + s.usedTitle);
    const label = texts().find((p) => Array.isArray(p.children) && p.children.includes(name))!;
    expect(label.numberOfLines).toBeUndefined();
    const views = vi.mocked(View).mock.calls.map(([p]) => StyleSheet.flatten(p.style));
    expect(views).toContainEqual(
      expect.objectContaining({ flexDirection: 'column', alignItems: 'stretch' }),
    );
    expect(views).toContainEqual(
      expect.objectContaining({ flexShrink: 1, maxWidth: '100%', flexBasis: 'auto' }),
    );
    expect(buttons().map((p) => p.a11yLabel)).toEqual(
      expect.arrayContaining([s.buy + ': ' + name, s.saveForNext + ': ' + name]),
    );
  },
);

it('recovers from a failed read and reserves once on double tap', async () => {
  const t = DICTIONARIES.en;
  const read = vi
    .spyOn(api, 'usedProducts')
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValue(list);
  const reserve = vi
    .spyOn(api, 'reserveForNext')
    .mockResolvedValue({
      ...list,
      products: [{ ...product, reservedForNext: true }],
      nextVisit: {} as UsedProducts['nextVisit'],
    });
  await render('en');
  expect(vi.mocked(ErrorText).mock.lastCall?.[0].children).toBe(t.error.network);
  await act(async () =>
    buttons()
      .find((p) => p.label === t.retry)!
      .onPress(),
  );
  expect(read).toHaveBeenCalledTimes(2);
  const action = buttons().find((p) => p.a11yLabel === t.visitProducts.saveForNext + ': ' + name)!;
  await act(async () => {
    action.onPress();
    action.onPress();
  });
  expect(reserve).toHaveBeenCalledTimes(1);
  expect(reserve).toHaveBeenCalledWith('past', 'wax');
  expect(texts().find((p) => p.role === 'status')?.children).toContain(
    t.visitProducts.chosenForNext,
  );
});
