import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, useLayoutEffect, type ReactNode } from 'react';
import { BusinessApi, type CounterProduct } from '../src/api';
import { visitMoney } from '../src/checkout';
import { DICTIONARIES } from '../src/i18n';
import { CounterProductList } from '../src/screens/CounterProductList';
import { counterSaleWords } from '../src/screens/counterSaleWords';
import { Dimensions, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';

type Props = {
  children?: ReactNode;
  testID?: string;
  accessibilityLiveRegion?: string;
  style?: StyleProp<ViewStyle>;
  numberOfLines?: number;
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
  return typeof props.children === 'string' ? null : props.children;
}
function MockGroup({ children }: Props) {
  return children;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  Text: MockControl,
  TextInput: MockControl,
  View: MockControl,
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
  jest
    .spyOn(Dimensions, 'get')
    .mockReturnValue({ width: 320, height: 640, scale: 1, fontScale: 2 });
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

const w = counterSaleWords.pl;
const prefix = 'Odżywka do włosów farbowanych '.repeat(5);
const oil: CounterProduct = {
  id: 'oil',
  name: prefix + 'Argan',
  priceGrosze: 1250,
  available: 0,
  barcode: null,
  catalogProductId: null,
};
const mask = { ...oil, id: 'mask', name: prefix + 'Keratin', available: -3 };
const select = jest.fn<(item: CounterProduct) => void>();
const render = (products: CounterProduct[]) =>
  act(async () =>
    root.render(
      h(CounterProductList, {
        api,
        salon,
        products,
        locale: 'pl',
        t: DICTIONARIES.pl,
        control: (item) =>
          h(MockControl, { accessibilityLabel: item.name, onPress: () => select(item) }),
      }),
    ),
  );
const input = () => [...mounted].find((p) => p.onChangeText);
const search = (text: string) => act(async () => input()!.onChangeText!(text));
const announcements = () =>
  [...mounted].filter((p) => p.accessibilityLiveRegion === 'polite').map((p) => p.children);
const actions = () => [...mounted].filter((p) => p.onPress);

it('replaces the failed search announcement when the catalog empties and recovers', async () => {
  await render([oil, mask]);
  await search('jojoba');
  expect(announcements()).toEqual([w.notFound]);
  expect(actions()).toHaveLength(0);
  expect(input()?.value).toBe('jojoba');

  await render([]);
  expect(announcements()).toEqual([w.noProducts]);
  expect([...mounted].some((p) => p.children === w.search)).toBe(false);

  const match = { ...mask, name: prefix + 'Jojoba' };
  await render([oil, match]);
  expect(announcements()).toEqual([]);
  expect(actions().map((p) => p.accessibilityLabel)).toEqual([match.name]);
  await search('');
  expect(actions()).toHaveLength(2);
});

it('keeps the correct price and stock when the same row changes from zero to negative to positive', async () => {
  const price = visitMoney(oil.priceGrosze, salon.currency, 'pl', true);
  for (const available of [0, -3, 4]) {
    await render([{ ...oil, available }]);
    const status = available > 0 ? w.left.replace('{n}', '4') : w.none;
    const details = [...mounted].filter(
      (p) => typeof p.children === 'string' && p.children.startsWith(price),
    );
    expect(details.map((p) => p.children)).toEqual([price + ' · ' + status]);
    expect(details[0]?.numberOfLines).toBeUndefined();
  }
});

it('allows wrapping beside the action and selects by the end of a long name at 320px and 200% text', async () => {
  await render([oil, mask]);
  await search('keratin');
  expect([...mounted].filter((p) => p.children === w.search)).toHaveLength(1);
  const row = [...mounted].find((p) => p.testID === 'counter-product');
  expect(StyleSheet.flatten(row?.style)).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap' });
  const column = [...mounted].find((p) => StyleSheet.flatten(p.style)?.flexShrink === 1);
  expect(StyleSheet.flatten(column?.style)).toMatchObject({ minWidth: 0, flexShrink: 1 });
  expect([...mounted].some((p) => p.children === mask.name)).toBe(true);
  expect(actions()).toHaveLength(1);
  actions()[0]!.onPress!();
  expect(select).toHaveBeenCalledWith(mask);
});
