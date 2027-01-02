import { afterEach, describe, expect, it, jest } from '@jest/globals';
import React, { createElement as h, type ReactNode } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import type { ClientApi, ShopOffer, ShopProduct } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { emptyMarketSelection, marketPrice, sellerOrder } from '../src/shop';
import { basketParts } from '../src/locales/basketParts';
import { marketWords, productCount } from '../src/screens/marketWords';
import type { Filters } from '../src/screens/market/catalog';
import { FilterScreen } from '../src/screens/market/FilterScreen';
import { OrderSummary } from '../src/screens/market/OrderSummary';
import { Sizes } from '../src/screens/market/Variants';
import { OldPrice } from '../src/screens/market/OldPrice';
import { MarketCard } from '../src/screens/market/MarketCard';

type Control = {
  label?: string;
  a11yLabel?: string;
  accessibilityLabel?: string;
  accessibilityRole?: string;
  accessibilityState?: { disabled: boolean };
  disabled?: boolean;
  pressed?: boolean;
  onPress: () => void;
  value?: boolean;
  onValueChange: (value: boolean) => void;
  children?: ReactNode;
};
const controls = new Map<string, Control>();
function mockControl(props: Control) {
  const name = props.accessibilityLabel ?? props.a11yLabel ?? props.label;
  if (name) controls.set(name, props);
  return props.children ?? props.label ?? null;
}
jest.mock('../src/ui', () => ({
  colors: {},
  useProductSurface: () => ({}),
  Heading: 'h1',
  ErrorText: 'aside',
  Button: mockControl,
  Chip: mockControl,
  Pressable: mockControl,
}));
jest.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  StyleSheet: { create: (styles: unknown) => styles },
  ScrollView: ({ children }: { children: ReactNode }) => children,
  View: ({ accessible, children }: { accessible?: boolean; children: ReactNode }) =>
    h('div', { 'aria-hidden': accessible === false }, children),
  Text: ({ style, children }: { style?: { textDecorationLine?: string }; children: ReactNode }) =>
    h(style?.textDecorationLine === 'line-through' ? 's' : 'span', null, children),
  Switch: mockControl,
  ActivityIndicator: mockControl,
  Image: 'img',
}));
jest.mock('../src/clientLocation', () => ({}));
jest.mock('../src/config', () => ({ API_URL: 'https://example.test' }));

afterEach(() => {
  controls.clear();
  jest.restoreAllMocks();
});
const offer: ShopOffer = {
  productId: 'small',
  variantLabel: '50 ml',
  available: true,
  currency: 'PLN',
  priceGrosze: 2499,
  fulfillment: ['shipping'],
  shippingPriceGrosze: 1200,
  salon: { name: 'Studio', slug: 'studio', city: 'Warszawa', addressLine: 'Polna 2' },
};
const product: ShopProduct = {
  id: 'serum',
  name: 'Serum',
  brand: 'A',
  category: 'skin_care',
  fromPriceGrosze: 2499,
  photoId: null,
  ean: null,
  description: null,
  offers: [offer],
};

describe.each(['pl', 'en', 'uk', 'ru'] as const)('Market %s', (locale) => {
  const t = DICTIONARIES[locale],
    words = marketWords[locale];
  const price = (amount: number) => marketPrice(amount, 'PLN', locale);
  it('keeps availability local until applied and clears the entire draft', () => {
    const onChange = jest.fn(),
      onBack = jest.fn();
    const initial = { ...emptyMarketSelection, brand: 'A' };
    let draft: Filters = initial;
    // Server rendering has no persistent state between renders. Retain the screen draft.
    function draw() {
      controls.clear();
      jest.spyOn(React, 'useState').mockImplementationOnce(() => [
        draft,
        (next: unknown) => {
          draft = next as Filters;
        },
      ]);
      render(
        h(FilterScreen, {
          locale,
          t,
          selection: initial,
          range: undefined,
          count: (filters) => (filters.available ? 0 : 2),
          onChange,
          onBack,
        }),
      );
    }
    draw();
    controls.get(t.salon.back)!.onPress();
    expect(onBack).toHaveBeenCalledTimes(1);
    controls.get(words.available)!.onValueChange(true);
    draw();
    expect(controls.get(words.available)?.value).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
    controls.get(words.apply)!.onPress();
    expect(onChange).toHaveBeenCalledWith({ ...initial, available: true });
    controls.get(t.catalog.clearLanguages)!.onPress();
    draw();
    expect(controls.get(words.available)?.value).toBe(false);
    // The brand, the order and the salon are chosen above the list, not here again.
    for (const name of [words.brand, words.sort, words.price, words.salon])
      expect(controls.has(name)).toBe(false);
    expect(onChange).toHaveBeenCalledTimes(1);
    controls.get(fill(words.show, { count: productCount(locale, 2) }))!.onPress();
    expect(onChange).toHaveBeenLastCalledWith(emptyMarketSelection);
  });
  it.each([true, false])('charges shipping only for delivery=%s', (delivery) => {
    const order = sellerOrder([product], new Map([[product.id, 2]]));
    const submit = jest.fn();
    const html = render(
      h(OrderSummary, {
        order,
        locale,
        delivery,
        label: words.apply,
        disabled: delivery,
        submit,
        notice: delivery ? t.shop.soldOut : undefined,
      }),
    );
    const basket = basketParts[locale];
    expect(html.includes(basket.delivery + '</span><span>' + price(1200))).toBe(delivery);
    expect(html).toContain(
      (delivery ? basket.onDelivery : basket.atSalon) +
        '</span><span>' +
        price(delivery ? 6198 : 4998),
    );
    expect(html.includes(t.shop.soldOut)).toBe(delivery);
    const button = controls.get(words.apply)!;
    expect(button).toMatchObject({
      accessibilityRole: 'button',
      accessibilityState: { disabled: delivery },
      disabled: delivery,
    });
    if (!delivery) {
      button.onPress();
      expect(submit).toHaveBeenCalledTimes(1);
    }
  });
  it('disables the sold-out size and selects an available alternative', () => {
    const choose = jest.fn();
    const large = { ...offer, productId: 'large', variantLabel: '100 ml' };
    const unavailable = { ...offer, productId: 'xl', variantLabel: '200 ml', available: false };
    render(
      h(Sizes, {
        offers: [offer, large, unavailable],
        current: offer,
        choose,
        soldOut: t.shop.soldOut,
      }),
    );
    expect(controls.get('50 ml')?.pressed).toBe(true);
    expect(controls.get('200 ml · ' + t.shop.soldOut)?.disabled).toBe(true);
    expect(controls.get('100 ml')?.disabled).toBe(false);
    controls.get('100 ml')!.onPress();
    expect(choose).toHaveBeenCalledWith('large');
  });
  it('strikes through only a higher previous price', () => {
    const old = (compareAtPriceGrosze?: number) =>
      render(
        h(OldPrice, {
          locale,
          offer: { ...offer, lowestPrice30dGrosze: 3100, compareAtPriceGrosze },
        }),
      );
    expect(old()).toBe('');
    expect(old(2400)).toBe('');
    expect(old(2499)).toBe('');
    const label = {
      pl: 'Najniższa cena z 30 dni przed obniżką',
      en: 'Lowest price in the 30 days before the reduction',
      uk: 'Найнижча ціна за 30 днів до зниження',
      ru: 'Самая низкая цена за 30 дней до снижения',
    }[locale];
    expect(old(3500)).toBe(`<s>${price(3500)}</s><span>${label} · ${price(3100)}</span>`);
  });
  it('loads the card and shows a decorative placeholder without a photo', async () => {
    const api = {
      shopProduct: jest.fn<ClientApi['shopProduct']>().mockResolvedValue(product),
    } as unknown as ClientApi;
    const onRefresh = jest.fn(),
      onBack = jest.fn();
    const card = h(MarketCard, {
      api,
      t,
      locale,
      id: product.id,
      soldOut: new Set<string>(),
      onRefresh,
      onBack,
      initialOfferId: offer.productId,
      basket: new Map(),
      saved: false,
      onSave: jest.fn(),
      onAdd: jest.fn(),
      onDelivery: jest.fn(),
      onOpenSalon: jest.fn(),
    });
    // Run the fetch effect explicitly since the server renderer skips effects.
    const loaded = Promise.withResolvers<ShopProduct>();
    jest.spyOn(React, 'useEffectEvent').mockImplementationOnce((fn) => fn);
    let runEffect!: React.EffectCallback;
    jest.spyOn(React, 'useEffect').mockImplementationOnce((effect) => {
      runEffect = effect;
    });
    jest
      .spyOn(React, 'useState')
      .mockImplementationOnce(() => [undefined, (value) => loaded.resolve(value as ShopProduct)]);
    render(card);
    expect(controls.has(t.loading)).toBe(true);
    const cleanup = runEffect();
    const result = await loaded.promise;
    cleanup?.();
    expect(onRefresh).toHaveBeenCalledWith(product.id, product);
    controls.clear();
    jest.spyOn(React, 'useState').mockImplementationOnce(() => [result, jest.fn()]);
    const html = render(card);
    expect(html).toContain('<h1>Serum</h1>');
    expect(html).toContain('aria-hidden="true"');
    expect(html).not.toContain('<img');
    controls.get(t.shop.backToShop)!.onPress();
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
