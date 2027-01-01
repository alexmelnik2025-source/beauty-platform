import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, Fragment, type ReactNode, useLayoutEffect } from 'react';
import { BusinessApi } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { productFields, serialize } from '../src/screens/productFormModel';
import { ProductPickerSheet } from '../src/screens/ProductPickerSheet';
import { usedProductsWords } from '../src/screens/usedProductsWords';
import type { VisitSaleProduct } from '../src/stock';

type Control = {
  accessibilityLabel?: string;
  accessibilityState?: { disabled?: boolean; checked?: boolean };
  accessibilityHint?: string;
  onChangeText?: (s: string) => void;
  disabled?: boolean;
  onPress?: () => void;
  children?: ReactNode;
};
const controls = new Set<Control>();
function MockControl(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return null;
}
function MockGroup({ children }: Control) {
  return children;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  View: MockGroup,
  Modal: MockGroup,
  KeyboardAvoidingView: MockGroup,
  Pressable: MockControl,
  TextInput: MockControl,
  FlatList: MockList,
  Text: MockControl,
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Pressable: MockControl,
  Button: MockControl,
  ErrorText: MockControl,
}));
const t = DICTIONARIES.pl;
const salon = {
  orgId: 'org',
  orgName: 'Org',
  locationId: 'loc',
  locationName: 'Salon',
  city: '',
  role: 'staff',
  currency: 'PLN',
} as const;
const api = new BusinessApi('', { get: async () => null, set: async () => {} });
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
    addEventListener: () => {},
    ownerDocument: { addEventListener: () => {} },
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  onAdd.mockClear();
});

function MockList({
  data,
  renderItem,
  ListEmptyComponent,
}: {
  data: VisitSaleProduct[];
  renderItem: (row: { item: VisitSaleProduct }) => ReactNode;
  ListEmptyComponent: ReactNode;
}) {
  return data.length
    ? data.map((item) => createElement(Fragment, { key: item.id }, renderItem({ item })))
    : ListEmptyComponent;
}

const words = usedProductsWords.pl;
const onAdd = jest.fn();
const control = (label: string) => [...controls].find((c) => c.accessibilityLabel === label);
const done = (count: number) => control(fill(words.done, { n: String(count) }))!;
const search = (query: string) => act(async () => control(words.search)!.onChangeText!(query));
const empty = () => [...controls].some((c) => c.children === t.products.searchNone);

function product(name: string, priceGrosze: number | null | undefined): VisitSaleProduct {
  // A partial inventory response can still contain an unpriced item.
  return {
    id: name.toLowerCase(),
    name,
    priceGrosze,
    active: true,
    stockQuantity: null,
    reserved: 0,
  } as VisitSaleProduct;
}

async function show(products: VisitSaleProduct[], usedIds: string[] = []) {
  await act(async () =>
    root.render(
      createElement(ProductPickerSheet, {
        api,
        salon,
        t,
        locale: 'pl',
        products,
        usedIds,
        editable: true,
        busy: false,
        error: '',
        money: (price) => price + ' gr',
        onClose: jest.fn(),
        onAdd,
      }),
    ),
  );
}

it('keeps a fruitless search until the matching draft receives a comma price', async () => {
  const draft = serialize({ ...productFields(), name: 'Wax', track: false, cost: '8,75' }, 'draft');
  expect(draft.priceGrosze).toBeNull();
  await show([]);
  await search('wax');
  await show([product('Oil', 900), product(draft.name, draft.priceGrosze)]);
  expect(empty()).toBe(true);
  expect(control('Wax')).toBeUndefined();
  expect(done(0).disabled).toBe(true);

  const priced = serialize({ ...productFields(draft), price: '12,05' }, 'active');
  expect(priced).toMatchObject({ priceGrosze: 1205, purchasePriceGrosze: 875 });
  await show([product('Oil', 900), product(priced.name, priced.priceGrosze)]);
  expect(empty()).toBe(false);
  expect(control('Oil')).toBeUndefined();
  expect(control('Wax')?.accessibilityHint).toContain('1205 gr');
  await act(async () => control('Wax')!.onPress!());
  expect(done(1).disabled).toBe(false);
  await act(async () => done(1).onPress!());
  expect(onAdd.mock.calls).toEqual([[['wax'], []]]);
});

it('cancels a removal on reselect and saves only the replacement across searches', async () => {
  await show([product('Oil', 900), product('Wax', 1205)], ['oil']);
  await act(async () => control('Oil')!.onPress!());
  expect(done(0).disabled).toBe(false);
  await search('missing');
  expect(empty()).toBe(true);
  await search('oil');
  expect(control('Oil')?.accessibilityState?.checked).toBe(false);
  await act(async () => control('Oil')!.onPress!());
  expect(done(1).disabled).toBe(true);

  await act(async () => control('Oil')!.onPress!());
  await search('wax');
  await act(async () => control('Wax')!.onPress!());
  await search('missing');
  expect(done(1).disabled).toBe(false);
  await act(async () => done(1).onPress!());
  expect(onAdd.mock.calls).toEqual([[['wax'], ['oil']]]);
});
