import { expect, it, jest } from '@jest/globals';
import {
  Children,
  isValidElement,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type ReactElement,
} from 'react';
import { BusinessApi, type ProductList, type Locale } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { MyShopScreen } from '../src/screens/MyShopScreen';
import { inventoryCache } from '../src/screens/ProductSalesSection';
import { simpleShopWords } from '../src/screens/simpleShopWords';
import { Button } from '../src/ui';

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
}));
jest.mock('../src/tabPage', () => ({ useTabPage: () => true }));
jest.mock('react', () => ({
  ...jest.requireActual<typeof import('react')>('react'),
  useState: jest.fn(),
  useEffect: jest.fn(),
  useRef: jest.fn(),
  useCallback: (fn: unknown) => fn,
}));

const empty = { products: [], sold30Days: [], reserved: [] };
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

type Control = {
  children?: ReactNode;
  accessibilityRole?: string;
  accessibilityLabel?: string;
  accessibilityState?: { selected?: boolean };
  style?: unknown;
  numberOfLines?: number;
  allowFontScaling?: boolean;
  label?: string;
  onPress?: () => void;
};
function controls(node: ReactNode): Control[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement<Control>(child) ? [child.props, ...controls(child.props.children)] : [],
  );
}

// Keep hook state between reads of the same products tab, and run its cleanup on exit.
function shop(locale: Locale = 'pl') {
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  const products = jest.spyOn(api, 'products').mockResolvedValue(empty);
  const salon = {
    orgId: 'org',
    locationId: 'loc',
    role: 'owner' as const,
    city: '',
    currency: 'PLN',
    orgName: 'Org',
    locationName: 'Salon',
  };
  const t = DICTIONARIES[locale];
  const slots: unknown[] = [];
  const cleanups: (() => void)[] = [];
  let i = 0;
  jest.mocked(useState).mockImplementation(<S>(initial?: S | (() => S)) => {
    const index = i++;
    if (index === slots.length) slots.push(initial);
    return [
      slots[index] as S,
      (next: unknown) => {
        slots[index] = typeof next === 'function' ? next(slots[index]) : next;
      },
    ];
  });
  jest
    .mocked(useRef)
    .mockImplementation(
      (initial: unknown) => (slots[i++] ??= { current: initial }) as React.RefObject<unknown>,
    );
  jest.mocked(useEffect).mockImplementation((effect) => {
    const cleanup = effect();
    if (cleanup) cleanups.push(cleanup);
  });
  function render() {
    i = 0;
    const screen = MyShopScreen({
      api,
      t,
      locale,
      salon,
      canEdit: true,
      timeZone: 'Europe/Warsaw',
      mayFindClients: true,
      onBack: jest.fn(),
    }) as ReactElement<{
      inventory: ProductList | null;
      loadFailed: boolean;
      header: ReactElement;
    }>;
    jest.mocked(useEffect).mockImplementation(() => {});
    const Products = screen.type as (
      props: typeof screen.props,
    ) => ReactElement<typeof screen.props>;
    return { ...Products(screen.props).props, header: controls(screen.props.header) };
  }
  return {
    products,
    render,
    t,
    cached: () => inventoryCache.peek(salon, 'org/loc'),
    close: () => cleanups.forEach((fn) => fn()),
  };
}

it.each([
  ['pl', '+ Produkt', 'Szukaj lub wpisz kod kreskowy'],
  ['en', '+ Product', 'Search or enter a barcode'],
  ['uk', '+ Товар', 'Пошук або штрихкод'],
  ['ru', '+ Товар', 'Поиск или штрихкод'],
] satisfies [Locale, string, string][])(
  'loads an empty shop with localized tiles and separate settings (%s)',
  async (locale, add, search) => {
    const words = simpleShopWords[locale];
    expect(Object.keys(words).sort()).toEqual(Object.keys(simpleShopWords.pl).sort());
    expect(words).toMatchObject({ add, search });
    for (const word of Object.values(words)) expect(word.trim()).not.toBe('');
    const page = shop(locale);
    expect(page.render().inventory).toBeNull();
    await flush();
    const { inventory, loadFailed, header } = page.render();
    expect(inventory).toEqual(empty);
    expect(loadFailed).toBe(false);
    expect(header.some((c) => c.children === page.t.shop.title)).toBe(true);
    expect(header.some((c) => c.accessibilityRole === 'tab')).toBe(false);
    const named = (label: string) => header.find((c) => c.accessibilityLabel === label);
    for (const [label, hint] of [
      [words.sell, words.sellHint],
      [words.hand, words.handHint],
    ] as const) {
      const tile = named(label);
      expect(tile?.accessibilityRole).toBe('button');
      const texts = controls(tile?.children);
      for (const text of [label, hint]) {
        const shown = texts.find((c) => c.children === text);
        expect(shown).toBeDefined();
        expect(shown?.numberOfLines).toBeUndefined();
        expect(shown?.allowFontScaling).not.toBe(false);
      }
    }
    expect(header.some((c) => c.label === '⚙ ' + page.t.navigation.shopSettingsTab)).toBe(true);
    page.close();
  },
);

it('keeps an empty catalogue usable when sales statistics are missing', async () => {
  const page = shop();
  page.products.mockResolvedValueOnce({ products: [], reserved: [] } as unknown as ProductList);
  page.render();
  await flush();
  expect(page.render().inventory).toEqual(empty);
  expect(page.cached()?.products).toEqual([]);
  page.close();
});

it.each([null, {}, { products: [null], sold30Days: [] }, { products: [], sold30Days: [null] }])(
  'rejects invalid inventory %j before caching and retries once on double press',
  async (response) => {
    const page = shop();
    page.products.mockResolvedValueOnce(response as unknown as ProductList);
    page.render();
    await flush();
    const failed = page.render();
    expect(failed.loadFailed).toBe(true);
    expect(failed.inventory).toBeNull();
    expect(page.cached()).toBeUndefined();
    const retry = failed.header.find((c) => c.label === page.t.retry);
    const button = Button({ label: page.t.retry, onPress: retry!.onPress! });
    expect(button.props.accessibilityLabel).toBe(page.t.retry);
    await Promise.all([button.props.onPress(), button.props.onPress()]);
    expect(page.products).toHaveBeenCalledTimes(2);
    expect(page.render()).toMatchObject({ inventory: empty, loadFailed: false });
    page.close();
  },
);

it('aborts on exit and discards a late response', async () => {
  const page = shop();
  let resolve!: (value: ProductList) => void;
  page.products.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  page.render();
  page.close();
  expect(page.products.mock.calls[0]?.[2]?.aborted).toBe(true);
  resolve(empty);
  await flush();
  expect(page.cached()).toBeUndefined();
  expect(page.render()).toMatchObject({ inventory: null, loadFailed: false });
});
