import {
  act,
  createElement,
  Fragment,
  isValidElement,
  useLayoutEffect,
  type ReactNode,
} from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, type BusinessApi } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { visitMoney } from '../src/checkout';
import { VisitScreen } from '../src/screens/VisitScreen';
import { usedProductsWords } from '../src/screens/usedProductsWords';
import { splitVolume } from '../src/productVolume';

type Control = {
  accessibilityLabel?: string;
  children?: ReactNode;
  disabled?: boolean;
  onPress?: () => void;
  onChangeText?: (text: string) => void;
};
const controls = new Set<Control>();
function NativeControl(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return null;
}
function FakeList({
  data,
  renderItem,
}: {
  data: { id: string }[];
  renderItem: (row: { item: { id: string } }) => ReactNode;
}) {
  return data.map((item) => createElement(Fragment, { key: item.id }, renderItem({ item })));
}
const shown = new Set<Control>();
function NativeText(props: Control) {
  useLayoutEffect(() => {
    shown.add(props);
    return () => {
      shown.delete(props);
    };
  }, [props]);
  return null;
}
function Group({ children }: Control) {
  return children;
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  useWindowDimensions: () => ({ width: 390, height: 800, fontScale: 1, scale: 1 }),
  ActivityIndicator: () => null,
  AppState: { currentState: 'active', addEventListener: () => ({ remove: vi.fn() }) },
  FlatList: FakeList,
  Modal: Group,
  View: Group,
  ScrollView: Group,
  KeyboardAvoidingView: Group,
  Text: NativeText,
  Image: () => null,
  Pressable: NativeControl,
  TextInput: NativeControl,
}));
vi.mock('expo-image-picker', () => ({}));
vi.mock('expo-secure-store', () => ({}));
vi.mock('../src/useReducedMotion', () => ({ useReducedMotion: () => true }));
vi.mock('../src/settleHold', () => ({ useSettleHold: () => {} }));
vi.mock('../src/screens/VisitActionLayout', () => ({
  VisitActionLayout: ({ action, error, children }: Record<string, ReactNode>) =>
    createElement(Fragment, null, children, error, action),
}));
vi.mock('../src/screens/VisitVoucherSection', () => ({
  VisitVoucherSection: () => null,
  invalidateVisitVoucherPayments: vi.fn(),
}));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('requestAnimationFrame', vi.fn());
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  root = createRoot({
    nodeType: 11,
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});
const t = DICTIONARIES.ru;
const words = usedProductsWords.ru;
const visitBase = {
  id: 'v',
  version: 1,
  service: { id: 'cut', name: 'Стрижка' },
  staff: { id: 's', displayName: 'Ilya' },
  customer: { id: 'c', name: 'Ewa' },
  paidAt: null as string | null,
  priceGrosze: 12000,
  tipGrosze: 0,
  availableBonusGrosze: 3000,
  date: '2025-01-15',
  time: '11:00',
  start: '2025-01-15T10:00:00Z',
  end: '2025-01-15T10:30:00Z',
};
const lotion = {
  id: 'r1',
  productId: 'lotion',
  name: 'Lotion 100 ml',
  quantity: 1,
  unitPriceGrosze: 10500,
  totalGrosze: 10500,
  status: 'reserved',
  saleId: null as string | null,
  photoId: null,
  productActive: true,
};
const comb = { ...lotion, id: 'r2', productId: 'comb', name: 'Comb', totalGrosze: 2000 };
const products = ['Wax', 'Oil'].map((name) => ({
  id: name,
  name,
  active: true,
  priceGrosze: 4000,
  stockQuantity: 5,
  barcode: null,
  catalogProductId: null,
}));

/** A small server: it refuses a product before "came" and a payment of another sum. */
function server(status: 'confirmed' | 'completed', rows = [lotion], used: string[] = []) {
  let visit = { ...visitBase, status };
  let reservations = rows.map((row) => ({ ...row }));
  let sales: { id: string; name: string; totalGrosze: number }[] = [];
  const marked = new Set(used);
  const log: string[] = [];
  const total = () => sales.reduce((sum, sale) => sum + sale.totalGrosze, 0);
  const sold = () => ({
    sales: sales.map((s) => ({
      ...s,
      productId: s.id,
      quantity: 1,
      unitPriceGrosze: s.totalGrosze,
    })),
    totalGrosze: total(),
    usedProductIds: [...marked],
  });
  const waiting = () => ({
    reservations: reservations.map((row) => ({ ...row })),
    toHandGrosze: 0,
  });
  const api = {
    absoluteUrl: (path: string) => path,
    appointment: vi.fn(async () => ({ ...visit, productsGrosze: total() })),
    visitPhotos: async () => ({ items: [] }),
    customer: async () => ({ products: [] }),
    products: async () => ({ products }),
    productSales: vi.fn(async () => sold()),
    visitReservations: vi.fn(async () => waiting()),
    setStatus: vi.fn(async () => {
      log.push('came');
      visit = { ...visit, status: 'completed', version: visit.version + 1 };
      return { ...visit, productsGrosze: total() };
    }),
    reservationAction: vi.fn(async (_o: string, _l: string, _v: string, id: string) => {
      if (visit.status !== 'completed') throw new ApiError(409, 'no', 'NOT_COMPLETED');
      const row = reservations.find((r) => r.id === id)!;
      if (row.status !== 'reserved') throw new ApiError(409, 'no', 'NOT_RESERVED');
      log.push('give ' + id);
      sales = [...sales, { id: 'sale-' + id, name: row.name, totalGrosze: row.totalGrosze }];
      reservations = reservations.map((r) =>
        r.id === id ? { ...r, status: 'handed', saleId: 'sale-' + id } : r,
      );
      return waiting();
    }),
    setUsedProduct: vi.fn(async (_o: string, _l: string, _v: string, id: string, on: boolean) => {
      log.push((on ? '+' : '-') + id);
      if (on) marked.add(id);
      else marked.delete(id);
      return sold();
    }),
    checkout: vi.fn(
      async (
        _o: string,
        _l: string,
        _v: string,
        version: number,
        body: { totalGrosze: number },
      ) => {
        if (version !== visit.version || body.totalGrosze !== visit.priceGrosze + total())
          throw new ApiError(409, 'changed', 'VERSION_CONFLICT');
        log.push('paid ' + body.totalGrosze);
        visit = { ...visit, paidAt: visit.end, version: version + 1 };
        return { ...visit, productsGrosze: total() };
      },
    ),
  };
  return { api, log };
}

const render = (node: ReactNode) => act(async () => root.render(node));
const settled = () => act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
const find = (label: string) =>
  [...controls].find(
    (c) =>
      c.accessibilityLabel === label ||
      (isValidElement<Control>(c.children) && c.children.props.children === label),
  );
async function press(label: string) {
  const found = find(label);
  if (!found)
    throw new Error(
      'Missing ' + label + ': ' + [...controls].map((c) => c.accessibilityLabel).join(', '),
    );
  await act(async () => {
    found.onPress!();
  });
  await settled();
}
const flat = (node: ReactNode): string =>
  Array.isArray(node) ? node.map(flat).join('') : typeof node === 'object' ? '' : String(node);
const texts = () => [...shown].map((c) => flat(c.children));
const give = (name: string) => fill(t.products.toHandGiveFor, { name });
const pay = (grosze: number) => find(visitMoney(grosze, 'PLN', 'ru') + ' · ' + t.checkout.settle);

async function open(data: ReturnType<typeof server>) {
  const salon = {
    orgId: 'org',
    locationId: 'loc',
    role: 'owner',
    city: 'Warsaw',
    currency: 'PLN',
    orgName: 'Org',
    locationName: 'Salon',
  } as const;
  await render(
    createElement(VisitScreen, {
      api: data.api as unknown as BusinessApi,
      salon,
      t,
      locale: 'ru',
      timeZone: 'Europe/Warsaw',
      id: 'v',
      canChange: true,
      onBack: vi.fn(),
      onChanged: vi.fn(),
    }),
  );
  await settled();
  await press(t.checkout.settle);
}

it('gives a reserved product in one tap, adds it to the bill and takes the new sum once', async () => {
  const data = server('completed');
  await open(data);
  expect(texts()).toContain(words.aside);
  expect(texts()).toContain('100\u00a0ml · 105,00\u00a0zł');
  await press(t.visit.paymentMethods.cash);
  expect(pay(12000)?.disabled).toBe(false);

  await press(give('Lotion 100 ml'));
  expect(texts()).toContain('✓ ' + words.handed);
  expect(texts()).toContain('Lotion 100 ml');
  expect(find(give('Lotion 100 ml'))).toBeUndefined();
  // The choice made before stays, only the sum grows.
  expect(pay(22500)?.disabled).toBe(false);
  await act(async () => {
    const button = pay(22500)!;
    button.onPress!();
    button.onPress!();
  });
  await settled();
  expect(data.log).toEqual(['give r1', 'paid 22500']);
});

it('marks "came" first when the visit is still confirmed and gives several products one by one', async () => {
  const data = server('confirmed', [lotion, comb]);
  await open(data);
  expect(texts()).toContain(words.asideMany);
  await act(async () => {
    find(give('Lotion 100 ml'))!.onPress!();
    find(give('Comb'))!.onPress!();
  });
  await settled();
  expect(data.log).toEqual(['came', 'give r1']);
  await press(give('Comb'));
  await press(t.checkout.terminal);
  expect(pay(24500)?.disabled).toBe(false);
  expect(data.log).toEqual(['came', 'give r1', 'give r2']);
});

it('does not take the old sum while the product is handed over and read again', async () => {
  const data = server('completed');
  await open(data);
  await press(t.visit.paymentMethods.cash);
  let finish!: () => void;
  const handed = data.api.reservationAction.getMockImplementation()!;
  data.api.reservationAction.mockImplementationOnce(async (...args) => {
    await new Promise<void>((resolve) => {
      finish = resolve;
    });
    return handed(...args);
  });
  await press(give('Lotion 100 ml'));
  expect(pay(12000)?.disabled).toBe(true);
  let read!: () => void;
  const sold = data.api.productSales.getMockImplementation()!;
  data.api.productSales.mockImplementationOnce(async () => {
    await new Promise<void>((resolve) => {
      read = resolve;
    });
    return sold();
  });
  finish();
  await settled();
  expect(pay(12000)?.disabled).toBe(true);
  read();
  await settled();
  expect(pay(22500)?.disabled).toBe(false);
  expect(data.api.checkout).not.toHaveBeenCalled();
});

it('keeps the bill when "came" or the handover is refused', async () => {
  const data = server('confirmed');
  await open(data);
  data.api.setStatus.mockRejectedValueOnce(new ApiError(503, 'down'));
  await press(give('Lotion 100 ml'));
  expect(data.api.reservationAction).not.toHaveBeenCalled();
  data.api.reservationAction.mockRejectedValueOnce(new ApiError(409, 'gone', 'OUT_OF_STOCK'));
  await press(give('Lotion 100 ml'));
  expect(texts()).toContain('! ' + t.products.outOfStock);
  await press(t.visit.paymentMethods.cash);
  expect(pay(12000)?.disabled).toBe(false);
  await press(give('Lotion 100 ml'));
  expect(pay(22500)?.disabled).toBe(false);
  expect(data.log).toEqual(['came', 'give r1']);
});

it('finds the product on the bill after a lost answer and never sells it twice', async () => {
  const data = server('completed');
  await open(data);
  const handed = data.api.reservationAction.getMockImplementation()!;
  data.api.reservationAction.mockImplementationOnce(async (...args) => {
    await handed(...args);
    throw new TypeError('Network request failed');
  });
  await press(t.visit.paymentMethods.cash);
  await press(give('Lotion 100 ml'));
  expect(texts()).toContain('✓ ' + words.handed);
  expect(pay(22500)?.disabled).toBe(false);
  expect(data.log).toEqual(['give r1']);
});

it('shows no block without reserved products and hides a sale taken off the bill', async () => {
  await open(server('completed', []));
  expect(texts()).not.toContain(words.aside);
  await act(async () => root.unmount());
  root = createRoot({
    nodeType: 11,
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
  await open(server('completed', [{ ...lotion, status: 'handed', saleId: null }]));
  expect(texts()).not.toContain(words.aside);
});

it('explains, marks and takes off the used products without touching the sum', async () => {
  const data = server('completed', [], ['Oil']);
  await open(data);
  const info = `${words.info}: ${words.title}`;
  expect(texts()).not.toContain(words.hint);
  await press(info);
  expect(texts()).toContain(words.hint);
  await press(info);
  expect(texts()).not.toContain(words.hint);
  await press(words.title + ' · Oil');
  await press('Wax');
  await press('Oil');
  await press(fill(words.done, { n: '1' }));
  expect(data.log).toEqual(['+Wax', '-Oil']);
  expect(find(words.title + ' · Wax')).toBeDefined();
  await press(t.visit.paymentMethods.cash);
  expect(pay(12000)?.disabled).toBe(false);
});

it.each([
  ['Lotion po goleniu 100 ml', 'Lotion po goleniu', '100\u00a0ml'],
  ['Pasta (75ml)', 'Pasta', '75\u00a0ml'],
  ['Pudr 9,5 g', 'Pudr', '9,5\u00a0g'],
  ['Comb', 'Comb', null],
  ['100 ml', '100 ml', null],
])('splits %s', (title, name, volume) => {
  expect(splitVolume(title)).toEqual({ name, volume });
});
