import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, useLayoutEffect, type ReactNode } from 'react';
import { BusinessApi, type CounterProduct, type Locale } from '../src/api';
import { visitMoney } from '../src/checkout';
import { DICTIONARIES } from '../src/i18n';
import { CounterProductList } from '../src/screens/CounterProductList';
import { counterSaleWords } from '../src/screens/counterSaleWords';
import { useCounterProducts } from '../src/screens/useCounterProducts';

type Props = {
  children?: ReactNode;
  label?: string;
  accessibilityLabel?: string;
  value?: string;
  onChangeText?: (text: string) => void;
  onPress?: () => void;
};
const mounted = new Set<Props>();
function MockControl(props: Props) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return null;
}
function MockGroup({ children }: Props) {
  return children;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  Text: MockControl,
  TextInput: MockControl,
  View: MockGroup,
}));
jest.mock('../src/ui', () => ({ colors: {}, Button: MockControl, Card: MockGroup }));
jest.mock('../src/screens/SaleProductRow', () => ({ ProductPhoto: () => null }));

const api = new BusinessApi('', { get: async () => null, set: async () => {} });
const salon = {
  orgId: 'org',
  orgName: 'Studio',
  locationId: 'loc',
  locationName: 'Salon',
  city: '',
  role: 'owner',
  currency: 'PLN',
} as const;
let root: { render(node: ReactNode): void; unmount(): void };
beforeEach(() => {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { createRoot } = jest.requireActual<{ createRoot(container: object): typeof root }>(
    'react-dom/client',
  );
  root = createRoot({
    nodeType: 11,
    addEventListener: jest.fn(),
    ownerDocument: { addEventListener: jest.fn() },
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  jest.restoreAllMocks();
});
function product(name: string, available: number | null = null): CounterProduct {
  return { id: name, name, priceGrosze: 1250, available, barcode: null, catalogProductId: null };
}
function list(products: CounterProduct[], locale: Locale = 'pl') {
  return h(CounterProductList, { api, salon, products, locale, t: DICTIONARIES[locale] });
}
const texts = () =>
  [...mounted].map((p) => p.children).filter((value) => typeof value === 'string');
const input = () => [...mounted].find((p) => p.onChangeText);
const more = () => [...mounted].find((p) => p.onPress);
const search = (text: string) => act(async () => input()!.onChangeText!(text));

it('filters the whole catalog before paging and resets the page on each edit', async () => {
  const names = Array.from({ length: 81 }, (_, i) => 'Żel ' + i);
  const rows = () => texts().filter((text) => text.startsWith('Żel'));
  await act(async () => root.render(list([...names.map((name) => product(name)), product('Wax')])));
  expect(rows()).toEqual(names.slice(0, 40));
  await act(async () => more()!.onPress!());
  expect(rows()).toEqual(names.slice(0, 80));
  await search('  ŻEL ');
  expect(rows()).toEqual(names.slice(0, 40));
  await act(async () => more()!.onPress!());
  expect(rows()).toEqual(names.slice(0, 80));
  await act(async () => more()!.onPress!());
  expect(rows()).toEqual(names);
  expect(more()).toBeUndefined();
  expect(texts()).not.toContain('Wax');
  await search('ax');
  expect(texts()).toContain('Wax');
  expect(rows()).toEqual([]);
  await search('');
  expect(rows()).toEqual(names.slice(0, 40));
});

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'distinguishes empty, unmatched and counted stock in %s',
  async (locale) => {
    const w = counterSaleWords[locale];
    const label = DICTIONARIES[locale].navigation.more;
    for (const word of [w.search, w.noProducts, w.notFound, w.left, w.none, label])
      expect(word.trim()).toBeTruthy();
    await act(async () => root.render(list([], locale)));
    expect(texts()).toEqual([w.noProducts]);
    expect(input()).toBeUndefined();
    const counts = [1, 2, 5, 21, 22];
    const products = Array.from({ length: 41 }, (_, i) => product('Wax ' + i, counts[i] ?? 0));
    await act(async () => root.render(list(products, locale)));
    expect(input()?.accessibilityLabel).toBe(w.search);
    expect(more()?.label).toBe(label);
    const price = visitMoney(1250, salon.currency, locale, true);
    for (const n of counts)
      expect(texts()).toContain(price + ' · ' + w.left.replace('{n}', String(n)));
    expect(texts()).toContain(price + ' · ' + w.none);
    await search('oil');
    expect(texts()).toEqual([w.notFound]);
    expect(more()).toBeUndefined();
  },
);

it('does not report missing stock as sold out', async () => {
  const incomplete: Partial<CounterProduct> = product('Oil');
  delete incomplete.available;
  delete incomplete.barcode;
  await act(async () => root.render(list([incomplete as CounterProduct, product('Wax')])));
  await search('oil');
  expect(texts()).toEqual(['Oil', visitMoney(1250, salon.currency, 'pl', true)]);
});

it('keeps the latest search and catalog when an older refresh finishes last', async () => {
  let refresh: ReturnType<typeof useCounterProducts>['load'];
  function Catalog() {
    const { products, load } = useCounterProducts(api, DICTIONARIES.pl, salon);
    refresh = load;
    return products && list(products);
  }
  let finishOld!: (items: CounterProduct[]) => void;
  const old = new Promise<CounterProduct[]>((resolve) => {
    finishOld = resolve;
  });
  jest
    .spyOn(api, 'counterProducts')
    .mockResolvedValueOnce([product('Wax'), product('Oil')])
    .mockReturnValueOnce(old)
    .mockResolvedValueOnce([product('New oil'), product('New wax')]);
  await act(async () => root.render(h(Catalog)));
  await act(async () => {
    void refresh();
  });
  await search('wax');
  await search('oil');
  expect(texts()).toContain('Oil');
  await act(async () => {
    await refresh();
  });
  expect(texts()).toContain('New oil');
  await act(async () => finishOld([product('Old oil')]));
  expect(input()?.value).toBe('oil');
  expect(texts()).toEqual(['New oil', visitMoney(1250, salon.currency, 'pl', true)]);
});
