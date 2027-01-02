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
import { counterSaleWords } from '../src/screens/counterSaleWords';
import { saleProductsWords } from '../src/screens/saleProductsWords';
import { splitVolume } from '../src/productVolume';

type Control = {
  accessibilityLabel?: string;
  children?: ReactNode;
  disabled?: boolean;
  onPress?: () => void;
  onChangeText?: (text: string) => void;
  onSubmitEditing?: () => void;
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
vi.mock('../src/screens/InvibWork', () => ({ VisitInvib: () => null }));
vi.mock('../src/screens/FinishVisit', () => ({ FinishVisit: () => null }));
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
  barcode: name === 'Oil' ? '5901234123457' : null,
  catalogProductId: null,
}));

/** A small server: it refuses a product before "came" and a payment of another sum. */
function server(status: 'confirmed' | 'completed', rows = [lotion], used: string[] = []) {
  let visit = { ...visitBase, status };
  let reservations = rows.map((row) => ({ ...row }));
  let sales: {
    id: string;
    name: string;
    totalGrosze: number;
    productId?: string;
    quantity?: number;
  }[] = [];
  const marked = new Set(used);
  const log: string[] = [];
  const total = () => sales.reduce((sum, sale) => sum + sale.totalGrosze, 0);
  const sold = () => ({
    sales: sales.map((s) => ({
      productId: s.id,
      quantity: 1,
      saleStaffId: 's',
      saleStaffName: 'Ilya',
      ...s,
      unitPriceGrosze: s.totalGrosze / (s.quantity ?? 1),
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
    lastVisit: async () => ({ lastVisit: null }),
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
    addProductSale: vi.fn(
      async (_o: string, _l: string, _v: string, productId: string, quantity: number) => {
        if (visit.status !== 'completed') throw new ApiError(409, 'no', 'NOT_COMPLETED');
        log.push(`sell ${productId} × ${quantity}`);
        sales = [
          ...sales,
          {
            id: `sale-${productId}-${sales.length}`,
            productId,
            name: productId,
            quantity,
            totalGrosze: 4000 * quantity,
          },
        ];
        return sold();
      },
    ),
    removeProductSale: vi.fn(async (_o: string, _l: string, _v: string, id: string) => {
      log.push('remove ' + id);
      sales = sales.filter((s) => s.id !== id);
      reservations = reservations.map((r) =>
        r.saleId === id ? { ...r, status: 'reserved', saleId: null } : r,
      );
      return sold();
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

const settle = (grosze: number) =>
  `${t.checkout.settle} · ${visitMoney(grosze, 'PLN', 'ru', true)}`;
const sale = saleProductsWords.ru;
const more = (name: string) => fill(counterSaleWords.ru.more, { name });
const billLine = (name: string, grosze: number) =>
  [name, fill(sale.by, { name: 'Ilya' }), visitMoney(grosze, 'PLN', 'ru', true)].join(' · ');
const addSum = (grosze: number) =>
  fill(sale.addSum, { amount: visitMoney(grosze, 'PLN', 'ru', true) });

async function open(
  data: ReturnType<typeof server>,
  {
    checkout = true,
    ...props
  }: {
    checkout?: boolean;
    role?: 'owner' | 'staff';
    ownStaffId?: string;
    onSettled?: () => void;
  } = {},
) {
  const { role = 'owner', ...rest } = props;
  const salon = {
    orgId: 'org',
    locationId: 'loc',
    role,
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
      ...rest,
    }),
  );
  await settled();
  if (checkout) await press(settle(12000));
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
  expect(find(billLine('Lotion · 100\u00a0ml', 10500))).toBeDefined();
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

it.each(['the visit', 'the checkout'])('sells several products together in %s', async (place) => {
  const data = server('confirmed', []);
  await open(data, { checkout: place === 'the checkout' });
  await press(sale.sale);
  expect(texts()).toContain(sale.ask);
  await press(more('Wax'));
  await press(more('Wax'));
  // A scanner types the barcode and ends it with Enter.
  await act(async () => find(words.search)!.onChangeText!('5901234123457'));
  await act(async () => find(words.search)!.onSubmitEditing!());
  await press(addSum(12000));
  expect(data.log).toEqual(['came', 'sell Wax × 2', 'sell Oil × 1']);
  expect(texts()).not.toContain(sale.ask);
  expect(find(billLine('Wax ×\u00a02', 8000))).toBeDefined();
  expect(find(billLine('Oil', 4000))).toBeDefined();
  if (place === 'the visit') await press(settle(24000));
  await press(t.visit.paymentMethods.cash);
  expect(pay(24000)?.disabled).toBe(false);
});

it('offers no old sum while a product is being sold', async () => {
  const data = server('completed', []);
  await open(data, { checkout: false });
  await press(sale.sale);
  await press(more('Wax'));
  let finish!: () => void;
  const sell = data.api.addProductSale.getMockImplementation()!;
  data.api.addProductSale.mockImplementationOnce(async (...args) => {
    await new Promise<void>((resolve) => {
      finish = resolve;
    });
    return sell(...args);
  });
  await act(async () => {
    const button = find(addSum(4000))!;
    button.onPress!();
    button.onPress!();
  });
  await settled();
  expect(find(settle(12000))).toBeUndefined();
  expect(find(t.checkout.settle)?.disabled).toBe(true);
  finish();
  await settled();
  expect(find(settle(16000))).toBeDefined();
  expect(data.log).toEqual(['sell Wax × 1']);
});

it('after a lost answer keeps only the products that are not on the bill', async () => {
  const data = server('completed', []);
  await open(data);
  await press(t.visit.paymentMethods.cash);
  await press(sale.sale);
  await press(more('Wax'));
  await press(more('Oil'));
  const sell = data.api.addProductSale.getMockImplementation()!;
  data.api.addProductSale.mockImplementationOnce(async (...args) => {
    await sell(...args);
    throw new TypeError('Network request failed');
  });
  await press(addSum(8000));
  expect(data.log).toEqual(['sell Wax × 1']);
  await press(addSum(4000));
  expect(data.log).toEqual(['sell Wax × 1', 'sell Oil × 1']);
  expect(pay(20000)?.disabled).toBe(false);
});

it('sells nothing when "came" is refused', async () => {
  const data = server('confirmed', []);
  data.api.setStatus.mockRejectedValueOnce(new ApiError(503, 'down'));
  await open(data, { checkout: false });
  await press(sale.sale);
  await press(more('Wax'));
  await press(addSum(4000));
  expect(data.log).toEqual([]);
  expect(find(settle(12000))).toBeDefined();
});

it('takes a product off the bill in the visit', async () => {
  const data = server('completed', []);
  await open(data, { checkout: false });
  await press(sale.sale);
  await press(more('Wax'));
  await press(addSum(4000));
  await press(billLine('Wax', 4000));
  await press(fill(t.products.removeSaleFor, { name: 'Wax' }));
  expect(data.log).toEqual(['sell Wax × 1', 'remove sale-Wax-0']);
  expect(find(settle(12000))).toBeDefined();
});

it.each([
  ['s', true],
  ['other', false],
  [undefined, false],
])('a specialist %s sells at the visit of s: %s', async (ownStaffId, may) => {
  const data = server('completed', []);
  await open(data, { checkout: false, role: 'staff', ownStaffId });
  expect(!!find(sale.sale)).toBe(may);
  await press(settle(12000));
  expect(!!find(sale.sale)).toBe(may);
});

it('tells once that the visit was paid', async () => {
  const onSettled = vi.fn();
  // Whoever settles visits one after another lands straight at the checkout.
  await open(server('completed', []), { checkout: false, onSettled });
  await press(t.visit.paymentMethods.cash);
  expect(onSettled).not.toHaveBeenCalled();
  await act(async () => pay(12000)!.onPress!());
  await settled();
  expect(onSettled).toHaveBeenCalledTimes(1);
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

it('puts a removed handover back on the same checkout screen and allows handing it over again', async () => {
  const data = server('completed');
  await open(data);
  await press(give(lotion.name));
  await press(billLine('Lotion · 100\u00a0ml', 10500));
  await press(fill(t.products.removeSaleFor, { name: lotion.name }));
  expect(texts()).not.toContain('✓ ' + words.handed);
  await press(give(lotion.name));
  expect(data.log).toEqual(['give r1', 'remove sale-r1', 'give r1']);
});

it('warns about an expired batch and keeps the original bill and reservation', async () => {
  const data = server('completed');
  await open(data);
  data.api.reservationAction.mockRejectedValueOnce(new ApiError(409, 'expired', 'LOT_EXPIRED'));
  await press(give(lotion.name));
  expect(texts()).toContain('! ' + t.products.lotExpired);
  expect(find(give(lotion.name))).toBeDefined();
  await press(t.visit.paymentMethods.cash);
  expect(pay(12000)?.disabled).toBe(false);
  expect(data.log).toEqual([]);
});
