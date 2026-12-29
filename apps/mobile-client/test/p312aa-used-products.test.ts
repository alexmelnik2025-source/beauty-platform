import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientApi, type UsedProducts } from '../src/api';
import { pl } from '../src/locales/pl';
import { UsedProductsCard } from '../src/screens/UsedProductsCard';
import { Button } from '../src/ui';

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  View: ({ children }: { children: ReactNode }) => children,
  Text: () => null,
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('../src/ui', () => ({
  Button: vi.fn(() => null),
  ErrorText: () => null,
  colors: {},
}));

let root: ReturnType<typeof createRoot>;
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
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

const product = {
  id: 'wax',
  name: 'Wax',
  brand: null,
  photoId: null,
  priceGrosze: 1000,
  available: true,
  reservedForNext: false,
};
const list: UsedProducts = {
  products: [product],
  currency: 'PLN',
  nextVisit: null,
  rebook: { serviceId: 'cut', staffId: 'ola' },
};
function client() {
  return new ClientApi('', { get: vi.fn(), set: vi.fn() });
}
async function renderList(first: unknown, api = client()) {
  const read = vi
    .spyOn(api, 'usedProducts')
    .mockResolvedValueOnce(first as UsedProducts)
    .mockResolvedValue(list);
  await act(async () =>
    root.render(
      createElement(UsedProductsCard, {
        api,
        t: pl,
        locale: 'pl',
        visitId: 'past',
        onBookNext: vi.fn(),
      }),
    ),
  );
  return read;
}
function button(label: string) {
  return vi.mocked(Button).mock.calls.find(([props]) => props.label === label)?.[0];
}

it.each([null, {}, { products: [null] }, { products: [{ ...product, id: '' }] }])(
  'allows retry after an incomplete list %j',
  async (first) => {
    const read = await renderList(first);
    expect(button(pl.retry)).toBeDefined();
    await act(async () => button(pl.retry)!.onPress());
    expect(read).toHaveBeenCalledTimes(2);
    expect(button(pl.visitProducts.buy)).toBeDefined();
  },
);

it('keeps products usable without offering a broken rebooking action', async () => {
  await renderList({ ...list, rebook: undefined });
  expect(button(pl.visitProducts.buy)).toBeDefined();
  expect(button(pl.visitProducts.bookNext)).toBeUndefined();
});

it('refreshes an incomplete reservation response without repeating the order', async () => {
  const api = client();
  const write = vi.spyOn(api, 'reserveForNext').mockResolvedValue(null as unknown as UsedProducts);
  const read = await renderList(list, api);
  read
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValue({ ...list, products: [{ ...product, reservedForNext: true }] });
  const reserve = button('Odłóż')!;
  vi.mocked(Button).mockClear();
  await act(async () => {
    reserve.onPress();
    reserve.onPress();
  });
  expect(read).toHaveBeenCalledTimes(2);
  expect(button(pl.visitProducts.buy)).toBeDefined();
  const retry = button(pl.retry)!;
  vi.mocked(Button).mockClear();
  await act(async () => retry.onPress());
  expect(write).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledTimes(3);
  expect(vi.mocked(Button).mock.lastCall?.[0]).toMatchObject({
    label: pl.visitProducts.bookNext,
    disabled: false,
  });
  expect(button(pl.visitProducts.buy)).toBeDefined();
});
