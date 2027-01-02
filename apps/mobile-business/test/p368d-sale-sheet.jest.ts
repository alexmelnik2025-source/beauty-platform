import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import {
  act,
  Children,
  isValidElement,
  createElement as h,
  useLayoutEffect,
  type ReactNode,
} from 'react';
import { PixelRatio } from 'react-native';
import { BusinessApi } from '../src/api';
import type { Cart, CartLine } from '../src/counterSale';
import { DICTIONARIES, fill } from '../src/i18n';
import { SaleSheet } from '../src/screens/SaleSheet';
import { counterSaleWords } from '../src/screens/counterSaleWords';
import { saleProductsWords } from '../src/screens/saleProductsWords';
import { usedProductsWords } from '../src/screens/usedProductsWords';
import type { VisitSaleProduct } from '../src/stock';

type Control = {
  children?: ReactNode;
  role?: string;
  accessibilityLabel?: string;
  accessibilityState?: { disabled?: boolean; busy?: boolean };
  disabled?: boolean;
  onPress?: () => void | Promise<void>;
  placeholder?: string;
  value?: string;
  onChangeText?: (text: string) => void;
};
const mounted = new Set<Control>();
function MockControl(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return Children.toArray(props.children).filter(isValidElement);
}
function MockList({
  data,
  renderItem,
  ListEmptyComponent,
}: {
  data: VisitSaleProduct[];
  renderItem: (info: { item: VisitSaleProduct }) => ReactNode;
  ListEmptyComponent: ReactNode;
}) {
  return data.length
    ? data.map((item) => h(MockControl, { key: item.id }, renderItem({ item })))
    : ListEmptyComponent;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  FlatList: MockList,
  Modal: MockControl,
  KeyboardAvoidingView: MockControl,
  Pressable: MockControl,
  View: MockControl,
  Text: MockControl,
  TextInput: MockControl,
  ActivityIndicator: MockControl,
}));
jest.mock('../src/screens/SaleProductRow', () => ({
  ProductPhoto: () => null,
  SheetHandle: () => null,
}));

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
const render = (node: ReactNode) => act(async () => root.render(node));
function one(props: Partial<Control>) {
  const matches = [...mounted].filter((control) =>
    Object.entries(props).every(([key, value]) => control[key as keyof Control] === value),
  );
  expect(matches).toHaveLength(1);
  return matches[0]!;
}
const labelled = (accessibilityLabel: string) => one({ accessibilityLabel });
const t = DICTIONARIES.pl;
const words = saleProductsWords.pl;
const api = new BusinessApi('https://example.test', { get: async () => null, set: async () => {} });
const salon = {
  orgId: 'org',
  orgName: 'Studio',
  locationId: 'loc',
  locationName: 'Salon',
  city: '',
  role: 'owner',
  currency: 'PLN',
} as const;
const common = { api, salon, t, locale: 'pl' } as const;
const gift: VisitSaleProduct = {
  id: 'gift',
  name: 'Olejek 30 ml',
  priceGrosze: 0,
  stockQuantity: null,
  reserved: 0,
  active: true,
  lowStockAt: null,
  effectiveLowStockAt: null,
  lowStock: false,
  purchasePriceGrosze: null,
  supplier: null,
  barcode: 'OIL-30',
  catalogProductId: null,
  inSalonShop: false,
  inMarketplace: false,
};
const premium = { ...gift, id: 'kit', name: 'Zestaw', barcode: null, priceGrosze: 99_999_999 };
const add = (amount: string) => labelled(fill(words.addSum, { amount: amount + '\u00a0zł' }));

function picker() {
  const onAdd = jest.fn<(lines: CartLine[]) => void>();
  const onClose = jest.fn();
  let cart: Cart = {};
  const show = (next = cart, busy = false, error = '') => {
    cart = next;
    return render(
      h(SaleSheet, {
        ...common,
        products: [gift, premium],
        cart,
        onCart: (change) => {
          cart = change(cart);
        },
        busy,
        error,
        onAdd,
        onClose,
      }),
    );
  };
  return { onAdd, show };
}

it('blocks an empty sale but submits a free item exactly once on a double tap', async () => {
  const sheet = picker();
  await sheet.show();
  const empty = labelled(words.addNone);
  expect(empty.accessibilityState?.disabled).toBe(true);
  await act(async () => {
    await empty.onPress!();
  });
  expect(sheet.onAdd).not.toHaveBeenCalled();
  await act(async () => {
    await labelled(fill(counterSaleWords.pl.more, { name: gift.name })).onPress!();
  });
  await sheet.show();
  const submit = add('0');
  expect(submit.disabled).toBe(false);
  await act(async () => {
    await Promise.all([submit.onPress!(), submit.onPress!()]);
  });
  expect(sheet.onAdd).toHaveBeenCalledTimes(1);
  expect(sheet.onAdd.mock.calls[0]![0]).toMatchObject([
    { product: { id: 'gift', priceGrosze: 0 }, quantity: 1, totalGrosze: 0 },
  ]);
});

it('keeps every grosz for 99 pieces even when search hides the selected row at 200% font', async () => {
  jest.spyOn(PixelRatio, 'getFontScale').mockReturnValue(2);
  const sheet = picker();
  await sheet.show({ kit: 99 });
  one({ children: '999\u00a0999,99\u00a0zł' });
  const search = usedProductsWords.pl.search;
  expect(labelled(search).placeholder).toBeUndefined();
  await act(async () => labelled(search).onChangeText!('Olejek'));
  one({ children: search });
  expect(labelled(search).value).toBe('Olejek');
  expect([...mounted].some((c) => c.children === premium.name)).toBe(false);
  await act(async () => {
    await add('98\u00a0999\u00a0999,01').onPress!();
  });
  expect(sheet.onAdd.mock.calls[0]![0]).toMatchObject([
    { product: { id: 'kit' }, quantity: 99, totalGrosze: 9_899_999_901 },
  ]);
});

it('blocks submission while busy and retries only the line left after a partial failure', async () => {
  const sheet = picker();
  const cart = { kit: 1, gift: 2 };
  await sheet.show(cart);
  const total = '999\u00a0999,99';
  await act(async () => {
    await add(total).onPress!();
  });
  expect(sheet.onAdd.mock.calls[0]![0]).toMatchObject([
    { product: { id: 'kit' }, quantity: 1 },
    { product: { id: 'gift' }, quantity: 2 },
  ]);
  await sheet.show(cart, true);
  expect(add(total).accessibilityState).toMatchObject({ busy: true, disabled: true });
  await act(async () => {
    await add(total).onPress!();
  });
  expect(sheet.onAdd).toHaveBeenCalledTimes(1);

  // The parent removes confirmed lines before reporting the next failure.
  await sheet.show({ gift: 2 }, false, 'Offline');
  expect(one({ role: 'alert' }).children).toBe('Offline');
  await act(async () => {
    await add('0').onPress!();
  });
  expect(sheet.onAdd).toHaveBeenCalledTimes(2);
  expect(sheet.onAdd.mock.calls[1]![0]).toMatchObject([
    { product: { id: 'gift' }, quantity: 2, totalGrosze: 0 },
  ]);
});
