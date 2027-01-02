import { checkoutCopy } from '@beauty/api-client/checkout';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { ApiError, ClientApi, type MarketBasket } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { basketParts } from '../src/locales/basketParts';
import { SharedParts } from '../src/screens/market/BasketParts';
import { SharedBasket, quantityOf } from '../src/screens/market/sharedBasket';
import { cartText, marketText } from '../src/shop';

const press = vi.fn();
vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  StyleSheet: { create: (s: unknown) => s },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  View: ({ children }: { children: ReactNode }) => children,
  Text: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));
vi.mock('../src/ui', () => ({
  colors: {},
  Pressable: (props: { children: ReactNode }) => {
    press(props);
    return props.children;
  },
  Button: (props: unknown) => {
    press(props);
    return null;
  },
}));
vi.mock('../src/screens/PickupTime', () => ({ PickupPicker: () => null }));
vi.mock('../src/screens/market/ProductCard', () => ({ ProductPhoto: () => null }));

const empty: MarketBasket = {
  revision: 3,
  country: 'PL',
  currency: 'PLN',
  parts: [],
  unavailable: [],
  calculation: null,
  totalGrosze: 0,
};
function part(slug: string, quantity: number, price: number): MarketBasket['parts'][number] {
  return {
    salon: { slug, name: slug, addressLine: '', city: '', postalCode: '' },
    pickup: { at: null, timezone: 'Europe/Warsaw', lapsed: false },
    items: [
      {
        marketOfferId: slug + '-oil',
        name: 'Oil',
        brand: null,
        variantLabel: null,
        photoId: null,
        seller: slug,
        catalogProductId: 'oil',
        quantity,
        priceGrosze: price,
        previousPriceGrosze: null,
        totalGrosze: quantity * price,
      },
    ],
    subtotalGrosze: quantity * price,
  };
}
const basket: MarketBasket = {
  ...empty,
  revision: 1,
  parts: [part('East', 3, 333), part('West', 1, 1001)],
  totalGrosze: 2000,
  calculation: { version: 'v1', expiresAt: '', confirmed: false },
};
const short: MarketBasket = {
  ...basket,
  revision: 2,
  parts: [basket.parts[0]!],
  totalGrosze: 999,
  unavailable: [
    {
      marketOfferId: 'West-oil',
      name: 'Oil',
      salon: 'West',
      reason: 'not_enough_stock',
      quantity: 2,
    },
  ],
};
function setup() {
  const api = new ClientApi('', { get: async () => null, set: async () => {} });
  vi.spyOn(api, 'marketBasket').mockResolvedValue(basket);
  const write = vi.spyOn(api, 'setBasketItem').mockResolvedValue(empty);
  const storage = () => ({ get: async () => undefined, set: async () => {} });
  const actions = new SharedBasket({
    api,
    personId: 'user',
    guest: [],
    store: { merge: storage(), order: storage() },
    onMerged: vi.fn(),
    onEnded: vi.fn(),
  });
  function render() {
    press.mockClear();
    return renderToStaticMarkup(
      createElement(SharedParts, {
        locale: 'ru',
        t: DICTIONARIES.ru,
        shared: { ...actions.snapshot(), actions },
        single: false,
        onOpen: vi.fn(),
      }),
    );
  }
  return { actions, write, render };
}

it('keeps salon prices and accessible controls separate at 320px and 200% text', async () => {
  const { actions, render, write } = setup();
  await actions.load();
  const html = render();
  expect(html).toContain(basketParts.ru.due + '9,99 zł');
  expect(html).toContain(basketParts.ru.due + '10,01 zł');
  expect(actions.snapshot().basket?.totalGrosze).toBe(2000);
  const controls = press.mock.calls.map(([p]) => p);
  expect(controls[0].style).toContainEqual({ flexBasis: '100%' });
  expect(controls.map((p) => p.accessibilityLabel ?? p.a11yLabel)).toEqual([
    'Oil, East, 9,99 zł',
    cartText.ru.decrease + ': Oil, East',
    cartText.ru.increase + ': Oil, East',
    checkoutCopy.ru.returns,
    checkoutCopy.ru.terms,
    'Oil, West, 10,01 zł',
    marketText.ru.remove + ': Oil, West',
    cartText.ru.increase + ': Oil, West',
    checkoutCopy.ru.returns,
    checkoutCopy.ru.terms,
  ]);
  write.mockRejectedValueOnce(new ApiError(409, 'stock', 'OUT_OF_STOCK', undefined, short));
  controls[7].onPress();
  await actions.load();
  expect(actions.snapshot().notice).toBe('OUT_OF_STOCK');
  expect(quantityOf(actions.snapshot().basket, 'West-oil')).toBe(2);
  const updated = render();
  expect(updated).toContain(basketParts.ru.notEnough);
  expect(updated).not.toContain('10,01 zł');
  const remove = press.mock.calls.at(-1)![0];
  expect(remove.a11yLabel).toBe(marketText.ru.remove + ': Oil, West');
  write.mockResolvedValueOnce({ ...short, revision: 3, unavailable: [] });
  remove.onPress();
  await actions.load();
  expect(write.mock.calls).toEqual([
    ['West-oil', 2, 1],
    ['West-oil', 0, 2],
  ]);
  expect(quantityOf(actions.snapshot().basket, 'West-oil')).toBe(0);
  expect(quantityOf(actions.snapshot().basket, 'East-oil')).toBe(3);
});

it.each([
  {},
  { ...basket, parts: [{ ...part('East', 1, 1), items: null }] },
  { ...basket, parts: [part('East', 0, 333)] },
  { ...basket, totalGrosze: undefined },
])('keeps the previous basket on incomplete write #%# and retries only once', async (response) => {
  const { actions, write, render } = setup();
  await actions.load();
  write.mockResolvedValueOnce(response as MarketBasket);
  await actions.change('West-oil', () => 0);
  expect(actions.snapshot().basket).toBe(basket);
  const retry = actions.snapshot().failure!.retry;
  retry();
  retry();
  await actions.load();
  expect(write.mock.calls).toEqual([
    ['West-oil', 0, 1],
    ['West-oil', 0, 1],
  ]);
  expect(actions.snapshot().failure).toBeUndefined();
  expect(render()).toBe('');
});

it('does not resend a late conflict after the session closed', async () => {
  const { actions, write } = setup();
  await actions.load();
  write.mockImplementationOnce(async () => {
    actions.close();
    throw new ApiError(409, 'changed', 'BASKET_CHANGED', undefined, { ...basket, revision: 2 });
  });
  await actions.change('West-oil', (n) => n + 1);
  expect(write).toHaveBeenCalledTimes(1);
});

it('does not automatically repeat a quantity change with a broken conflict response', async () => {
  const { actions, write } = setup();
  await actions.load();
  const incomplete = { ...basket, revision: 2, unavailable: undefined } as unknown as MarketBasket;
  write.mockRejectedValueOnce(
    new ApiError(409, 'changed', 'BASKET_CHANGED', undefined, incomplete),
  );
  await actions.change('West-oil', (n) => n + 1);
  expect(write).toHaveBeenCalledTimes(1);
  expect(actions.snapshot().basket).toBe(basket);
  expect(actions.snapshot().failure?.during).toBe('change');
});
