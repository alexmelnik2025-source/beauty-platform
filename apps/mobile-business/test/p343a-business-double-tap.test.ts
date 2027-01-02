import {
  act,
  createElement,
  Fragment,
  isValidElement,
  useLayoutEffect,
  type ReactNode,
} from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BusinessApi } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { visitMoney } from '../src/checkout';
import { saveVisitLabel } from '../src/screens/visitPrimaryAction';
import { priceLocale, type MyRights } from '../src/newVisit';
import { NewVisitScreen } from '../src/screens/NewVisitScreen';
import { VisitScreen } from '../src/screens/VisitScreen';
import { CounterSaleScreen } from '../src/screens/CounterSaleScreen';
import { counterSaleWords } from '../src/screens/counterSaleWords';
import { ProductForm } from '../src/screens/ProductForm';
import { formWords } from '../src/screens/productFormWords';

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
function Group({ children }: Control) {
  return children;
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  useWindowDimensions: () => ({ width: 390, height: 800, fontScale: 1, scale: 1 }),
  ActivityIndicator: () => null,
  FlatList: () => null,
  View: Group,
  ScrollView: Group,
  KeyboardAvoidingView: Group,
  Text: () => null,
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
// Visit forms start prefilled, so only mount their footer. Checkout and sale need the selectors too.
vi.mock('../src/screens/VisitActionLayout', () => ({
  VisitActionLayout: ({
    action,
    children,
    scrollRef,
    scrollableAction,
  }: {
    action: ReactNode;
    children: ReactNode;
    scrollRef?: unknown;
    scrollableAction?: boolean;
  }) => createElement(Fragment, null, scrollRef && !scrollableAction ? null : children, action),
}));
vi.mock('../src/screens/ProductSalesSection', () => ({
  ProductSalesSection: () => null,
  invalidateSaleStock: vi.fn(),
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
const salon = {
  orgId: 'org',
  locationId: 'loc',
  role: 'owner',
  city: 'Warsaw',
  currency: 'PLN',
  orgName: 'Org',
  locationName: 'Salon',
} as const;
const common = { salon, t, locale: 'ru', timeZone: 'Europe/Warsaw', onBack: vi.fn() } as const;
const render = (node: ReactNode) => act(async () => root.render(node));
function control(label: string) {
  const found = [...controls].find(
    (c) =>
      c.accessibilityLabel === label ||
      (isValidElement<Control>(c.children) && c.children.props.children === label),
  );
  if (!found)
    throw new Error(
      'Missing ' + label + ': ' + [...controls].map((c) => c.accessibilityLabel).join(', '),
    );
  return found;
}
const press = (label: string) =>
  act(async () => {
    control(label).onPress!();
  });
function pendingWrite() {
  let finish!: (value: unknown) => void;
  const response = new Promise((resolve) => {
    finish = resolve;
  });
  return { request: vi.fn(() => response), finish };
}
async function tap(
  label: string,
  count: number,
  write: ReturnType<typeof pendingWrite>,
  result: unknown,
) {
  const button = control(label);
  expect(button.disabled).not.toBe(true);
  // Dispatch the whole burst before React can commit the disabled state.
  await act(async () => {
    for (let i = 0; i < count; i++) button.onPress!();
  });
  expect(write.request).toHaveBeenCalledTimes(1);
  expect(control(label).disabled).toBe(true);
  await act(async () => write.finish(result));
  expect(write.request).toHaveBeenCalledTimes(1);
}

const date = '2027-01-15';
const staff = { id: 'anna', active: true, displayName: 'Anna', serviceIds: ['cut'] };
const service = {
  id: 'cut',
  name: 'Cut',
  active: true,
  staffIds: ['anna'],
  durationMinutes: 30,
  priceGrosze: 9000,
};
it.each([2, 3])('creates one visit for %i save taps', async (count) => {
  const write = pendingWrite();
  const onCreated = vi.fn();
  const api = {
    services: async () => [service],
    staff: async () => [staff],
    calendar: async () => ({ appointments: [] }),
    availability: async () => ({
      durationMinutes: 30,
      slots: [{ date, time: '11:00', start: date + 'T10:00:00Z', staffIds: ['anna'] }],
    }),
    createAppointment: write.request,
  } as unknown as BusinessApi;
  await render(
    createElement(NewVisitScreen, {
      ...common,
      api,
      date,
      today: date,
      me: { role: 'owner', permissions: {} } as MyRights,
      mineId: null,
      preset: {
        serviceId: 'cut',
        staffId: 'anna',
        date,
        time: '11:00',
        client: { name: 'Ewa', phone: '+48600500400', email: '' },
      },
      onCreated,
    }),
  );
  await tap(
    saveVisitLabel(
      t.newVisit.save,
      service.priceGrosze,
      salon.currency,
      priceLocale(salon.currency, common.locale),
    ),
    count,
    write,
    { id: 'saved', date },
  );
  expect(onCreated).toHaveBeenCalledTimes(1);
});

it.each([2, 3])('records one arrival for %i taps', async (count) => {
  const { write, visit, onChanged } = await openVisit('confirmed');
  await tap(t.visit.markCame, count, write, { ...visit, status: 'completed', priceGrosze: 9000 });
  expect(write.request).toHaveBeenCalledWith('org', 'loc', 'v', 1, 'completed');
  expect(onChanged).toHaveBeenCalledTimes(1);
});
it.each([2, 3])('charges once for %i cash checkout taps', async (count) => {
  const { write, visit, onChanged } = await openVisit('completed');
  await press(t.checkout.settle);
  await press(t.visit.paymentMethods.cash);
  await tap(
    visitMoney(9000, salon.currency, common.locale) + ' · ' + t.checkout.settle,
    count,
    write,
    { ...visit, paidAt: visit.end },
  );
  expect(write.request).toHaveBeenCalledWith(
    'org',
    'loc',
    'v',
    1,
    expect.objectContaining({ method: 'cash', totalGrosze: 9000 }),
  );
  expect(onChanged).toHaveBeenCalledTimes(1);
});
async function openVisit(status: 'confirmed' | 'completed') {
  const visit = {
    id: 'v',
    version: 1,
    status,
    service,
    staff,
    paidAt: null,
    priceGrosze: status === 'confirmed' ? null : 9000,
    tipGrosze: 0,
    date: '2025-01-15',
    time: '11:00',
    start: '2025-01-15T10:00:00Z',
    end: '2025-01-15T10:30:00Z',
  };
  const write = pendingWrite();
  const onChanged = vi.fn();
  const api = {
    appointment: async () => visit,
    visitPhotos: async () => ({ items: [] }),
    visitReservations: async () => ({ reservations: [], toHandGrosze: 0 }),
    [status === 'confirmed' ? 'setStatus' : 'checkout']: write.request,
  } as unknown as BusinessApi;
  await render(
    createElement(VisitScreen, { ...common, api, id: visit.id, canChange: true, onChanged }),
  );
  return { visit, write, onChanged };
}

it.each([2, 3])('sends one counter sale for %i taps', async (count) => {
  const w = counterSaleWords.ru;
  const write = pendingWrite();
  const product = { id: 'wax', name: 'Wax', priceGrosze: 1000, available: 2 };
  const api = {
    counterProducts: async () => [product],
    staff: async () => [],
    sellOverCounter: write.request,
  } as unknown as BusinessApi;
  await render(createElement(CounterSaleScreen, { ...common, api, mayFindClients: false }));
  await press(fill(w.more, { name: product.name }));
  const amount = visitMoney(product.priceGrosze, salon.currency, common.locale, true);
  await press(fill(w.next, { n: '1', amount }));
  await press(t.visit.paymentMethods.cash);
  await tap(fill(w.sell, { amount }), count, write, {
    id: 'sale',
    lines: [{ saleId: 'line', name: 'Wax', remaining: 1, quantity: 1 }],
    totalGrosze: 1000,
    paymentMethod: 'cash',
  });
});

it.each([2, 3])('saves one active product for %i taps', async (count) => {
  const w = formWords.ru;
  const write = pendingWrite();
  const onSaved = vi.fn();
  const api = {
    productForm: () => ({ settings: async () => ({ drafts: [] }), save: write.request }),
  } as unknown as BusinessApi;
  await render(
    createElement(ProductForm, { ...common, api, onCancel: vi.fn(), onSaved, vat: null }),
  );
  await act(async () => control(w.name).onChangeText!('Wax'));
  await press(w.next);
  await act(async () => control(w.price).onChangeText!('10'));
  await tap(w.save, count, write, undefined);
  expect(onSaved).toHaveBeenCalledTimes(1);
});
