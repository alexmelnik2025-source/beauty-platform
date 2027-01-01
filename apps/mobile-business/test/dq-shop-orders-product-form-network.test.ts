import {
  Children,
  isValidElement,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { DeliveryCard } from '../src/screens/DeliveryCard';
import { ApiError, BusinessApi, type Product } from '../src/api';
import { BusinessNetwork } from '../src/network';
import { pl } from '../src/locales/pl';
import { simpleShopWords } from '../src/screens/simpleShopWords';
import { ShopOrdersScreen } from '../src/screens/ShopOrdersScreen';
import { ShippingOrderRow } from '../src/screens/ShippingOrderRow';
import { ProductForm } from '../src/screens/ProductForm';
import { formWords } from '../src/screens/productFormWords';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useCallback: (fn: unknown) => fn,
  useEffect: vi.fn(),
  useMemo: vi.fn(),
  useRef: vi.fn(),
  useState: vi.fn(),
}));
vi.mock('../src/formDrafts', () => ({
  useFormDraft: (_key: string, initial: unknown) => useState(initial),
}));
vi.mock('../src/screens/ToHandSection', () => ({ invalidateVisitReservations: vi.fn() }));
vi.mock('../src/screens/ProductSalesSection', () => ({ invalidateSaleStock: vi.fn() }));

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

type Control = {
  maxLength?: number;
  error?: string;
  product?: Product;
  fieldError?: string;
  onChange?: (id: string, value: string) => void;
  action?: string;
  onHand?: () => void;
  label?: string;
  accessibilityLabel?: string;
  children?: ReactNode;
  value?: string;
  disabled?: boolean;
  onPress?: () => void;
  onChangeText?: (s: string) => void;
};
function controls(node: ReactNode): Control[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement<Control>(child) ? [child.props, ...controls(child.props.children)] : [],
  );
}

// Shallow render with independent hook storage for each component, including row locks.
function mount(render: () => ReactNode) {
  const state: unknown[] = [];
  const refs: { current: unknown }[] = [];
  const effects: { deps?: React.DependencyList; cleanup: ReturnType<React.EffectCallback> }[] = [];
  const memo: unknown[] = [];
  return () => {
    let i = 0,
      r = 0,
      e = 0,
      m = 0;
    vi.mocked(useState).mockImplementation((initial?: unknown): [unknown, (v: unknown) => void] => {
      const slot = i++;
      if (slot === state.length) state.push(typeof initial === 'function' ? initial() : initial);
      return [
        state[slot],
        (v) => {
          state[slot] = typeof v === 'function' ? v(state[slot]) : v;
        },
      ];
    });
    vi.mocked(useRef).mockImplementation((value: unknown) => (refs[r++] ??= { current: value }));
    vi.mocked(useMemo).mockImplementation((fn) => (memo[m++] ??= fn()));
    vi.mocked(useEffect).mockImplementation((fn, deps) => {
      const index = e++;
      const prev = effects[index];
      if (prev && deps?.every((d, k) => d === prev.deps?.[k])) return;
      prev?.cleanup?.();
      effects[index] = { deps, cleanup: fn() };
    });
    const tree = render();
    const items = controls(tree);
    return {
      tree,
      items,
      find: (label: string) =>
        items.find((c) => c.label === label || c.accessibilityLabel === label),
    };
  };
}

async function setup() {
  vi.useFakeTimers();
  const network = new BusinessNetwork();
  const requests: {
    url: string;
    signal?: AbortSignal | null;
    reply: (value: unknown) => void;
    lose: () => void;
  }[] = [];
  const api = new BusinessApi(
    '',
    { get: async () => null, set: async () => {} },
    async (url, init) => {
      if (url.includes('/auth/')) return Response.json({ accessToken: 'test' });
      return new Promise<Response>((resolve, reject) =>
        requests.push({
          url,
          signal: init?.signal,
          reply: (value) => resolve(Response.json(value)),
          lose: () => reject(new TypeError()),
        }),
      );
    },
    'test',
    network,
  );
  await api.verifyCode({ email: 'a@example.org' }, '123456', 'pl');
  const props = {
    api,
    t: pl,
    locale: 'pl' as const,
    salon: {
      orgId: 'org',
      locationId: 'loc',
      role: 'owner' as const,
      city: '',
      currency: 'PLN',
      orgName: 'Org',
      locationName: 'Salon',
    },
    onBack: vi.fn(),
    onSaved: vi.fn(),
    onCancel: vi.fn(),
  };
  const screen = mount(() => ShopOrdersScreen(props));
  const root = screen().tree as React.ReactElement<
    Parameters<typeof ShopOrdersScreen>[0] & { canShip: boolean }
  >;
  const Orders = root.type as (props: typeof root.props) => ReactNode;
  const orders = mount(() => Orders(root.props));
  const form = mount(() => ProductForm(props));
  const staff = mount(() => ShopOrdersScreen({ ...props, salon: staffSalon }));
  const staffSalon = { ...props.salon, role: 'staff' as const };
  const flush = () => vi.advanceTimersByTimeAsync(0);
  async function retry() {
    await vi.advanceTimersByTimeAsync(31000);
    network.snapshot()!.retry!();
    await flush();
  }
  return { props, requests, network, orders, staff, form, flush, retry };
}

const o = pl.businessMenu.orders;
const w = formWords.pl;
const empty = { orders: [], currency: 'PLN' };
const item = {
  id: 'item',
  appointmentId: 'visit',
  name: 'Maska',
  quantity: 1,
  totalGrosze: 1000,
  status: 'reserved',
  canHandOver: true,
};
it('retries permissions without granting delivery access to front desk staff', async () => {
  const { staff, requests, retry, flush } = await setup();
  staff();
  await retry();
  staff();
  expect(requests[0]!.signal!.aborted).toBe(true);
  requests[1]!.reply({ me: { permissions: { frontDesk: true, manageShop: false } } });
  await flush();
  expect(staff().tree).toMatchObject({ props: { canShip: false } });
});
it('retries only reservations and ignores an old tab even if its fetch resolves late', async () => {
  const { orders, requests, retry, flush } = await setup();
  orders();
  requests[1]!.reply(empty);
  await retry();
  orders();
  expect(requests[2]!.url).toContain('status=open');
  orders().find(simpleShopWords.pl.given)!.onPress!();
  orders();
  expect(requests[2]!.signal!.aborted).toBe(true);
  requests[3]!.reply(empty);
  requests[2]!.reply({ ...empty, orders: [item] });
  await flush();
  expect(orders().items.find((c) => c.action === o.handOver)).toBeUndefined();
  expect(orders().items.some((c) => c.children === o.emptyDone)).toBe(true);
});
it('checks the exact reservation after two taps and a lost sale response', async () => {
  const { orders, requests, flush } = await setup();
  orders();
  requests[0]!.reply({ ...empty, orders: [item] });
  requests[1]!.reply(empty);
  await flush();
  orders().items.find((c) => c.action === o.handOver)!.onPress!();
  expect(requests).toHaveLength(2);
  const hand = orders().items.find((c) => c.onHand)!.onHand!;
  hand();
  hand();
  requests[2]!.lose();
  await flush();
  expect(requests[3]!.url).toMatch(/visit\/reservations$/);
  requests[3]!.reply({ reservations: [{ ...item, status: 'handed' }] });
  await flush();
  expect(orders().items.some((c) => c.children === o.emptyOpen)).toBe(true);
  expect(requests).toHaveLength(4);
  expect(orders().items.find((c) => c.action === o.handOver)).toBeUndefined();
  expect(requests.filter((r) => r.url.endsWith('hand-over'))).toHaveLength(1);
});

it.each(['pickup', 'delivery'])('blocks %s until the verification read succeeds', async (kind) => {
  const { orders, requests, retry, flush } = await setup();
  const pickup = kind === 'pickup';
  const order = {
    id: 'ab12cd34',
    name: 'Ewa',
    items: [],
    currency: 'PLN',
    totalGrosze: 1000,
    status: pickup ? 'accepted' : 'shipped',
    ...(pickup ? { pickupAt: '2027-01-12T10:00:00Z', pickupTimezone: 'UTC' } : {}),
  };
  orders();
  requests[0]!.reply(empty);
  requests[1]!.reply({ orders: [order] });
  await flush();
  const card = () =>
    orders().items.find((c) => c.action === (pickup ? o.handOver : pl.shipping.deliver));
  card()!.onPress!();
  expect(requests).toHaveLength(2);
  let rowProps: Parameters<typeof ShippingOrderRow>[0];
  const row = mount(() => ShippingOrderRow(rowProps));
  function action() {
    const screen = orders();
    if (pickup)
      return { onPress: screen.items.find((c) => c.onHand)?.onHand, disabled: card()?.disabled };
    rowProps = screen.items.find((c) => 'order' in c) as typeof rowProps;
    return row().find(pl.shipping.deliver);
  }
  const hand = action()!.onPress!;
  hand();
  hand();
  requests[2]!.lose();
  await flush();
  orders();
  expect(action()!.disabled).toBe(true);
  await retry();
  orders();
  expect(requests[3]!.signal!.aborted).toBe(true);
  requests[4]!.reply({ orders: [{ ...order, status: 'delivered' }] });
  await flush();
  expect(orders().items.some((c) => c.children === o.emptyOpen)).toBe(true);
  expect(requests.filter((r) => r.url.endsWith('/status'))).toHaveLength(1);
});

it('keeps entered fields across stalled settings and draft card reads', async () => {
  const { form, requests, retry, flush } = await setup();
  form().find(w.name)!.onChangeText!('Manual');
  await retry();
  form();
  requests[1]!.reply({
    drafts: [{ name: 'Draft', draftId: 'd', catalogProductId: 'card', variants: [] }],
  });
  await flush();
  form().find(w.draft + ' · Draft')!.onPress!();
  await retry();
  expect(requests[3]!.url).toContain('/catalog/card');
  requests[3]!.lose();
  await flush();
  expect(form().find(w.name)!.value).toBe('Manual');
  expect(form().find(w.draft + ' · Draft')!.disabled).toBe(false);
});
it('retries only the current search and discards late results', async () => {
  const { form, requests, retry, flush, network } = await setup();
  form().find(w.search)!.onChangeText!('old');
  requests[0]!.reply({ drafts: [] });
  form().find(w.search)!.onChangeText!('new');
  await retry();
  expect(requests[3]!.url).toContain('q=new');
  requests[3]!.reply({ products: [{ id: 'p', name: 'New' }] });
  requests[1]!.reply({ products: [{ id: 'q', name: 'Old' }] });
  await flush();
  expect(form().find('New')).toBeDefined();
  expect(form().find('Old')).toBeUndefined();
  expect(network.snapshot()).toBeNull();
});

it('stops announcing loading while waiting for the offline retry of reservations', async () => {
  const { orders, requests, network, flush } = await setup();
  orders();
  requests[1]!.reply(empty);
  requests[0]!.lose();
  await flush();
  expect(network.snapshot()?.retry).toBeDefined();
  expect(orders().items.some((c) => c.children === pl.loading)).toBe(false);
  network.snapshot()!.retry!();
  await flush();
  orders();
  requests[2]!.reply(empty);
  await flush();
  expect(orders().items.some((c) => c.children === o.emptyOpen)).toBe(true);
});

it('marks the rejected delivery quantity by request order after the catalogue is reordered', async () => {
  const { props, flush } = await setup();
  const products = ['wax', 'oil'].map(
    (id) => ({ id, active: true, supplier: null, stockQuantity: 3 }) as Product,
  );
  const delivery = vi
    .spyOn(props.api, 'delivery')
    .mockRejectedValueOnce(new TypeError())
    .mockRejectedValueOnce(
      new ApiError(400, 'Invalid', 'VALIDATION_ERROR', [
        { path: 'items.0.quantity', message: 'Invalid' },
      ]),
    );
  vi.spyOn(props.api, 'products').mockResolvedValue({ products } as Awaited<
    ReturnType<BusinessApi['products']>
  >);
  vi.spyOn(props.api, 'stockHistory').mockResolvedValue({ movements: [] } as Awaited<
    ReturnType<BusinessApi['stockHistory']>
  >);
  const card = mount(() => DeliveryCard({ ...props, products, sold30: new Map() }));
  const change = card().items.find((c) => c.product)!.onChange!;
  change('wax', '2');
  change('oil', '1');
  async function submit() {
    const save = card().find(pl.products.deliverySave.replace('{n}', '3'))!.onPress!;
    save();
    save();
    card();
    await flush();
  }
  await submit();
  products.reverse();
  await submit();
  expect(delivery).toHaveBeenCalledTimes(2);
  expect(delivery.mock.calls[1]![2][0]!.productId).toBe('wax');
  expect(
    card()
      .items.filter((c) => c.fieldError)
      .map((c) => c.product?.id),
  ).toEqual(['wax']);
});

it.each([w.stock, w.low])(
  'validates pasted %s before it can become a different valid count',
  async (label) => {
    const { form } = await setup();
    const primary = () =>
      form().items.find(
        (item) =>
          isValidElement<{ children: ReactNode }>(item.children) &&
          (item.children.props.children === w.next || item.children.props.children === w.save),
      )!;
    form().find(w.name)!.onChangeText!('Wax');
    primary().onPress!();
    form().find(w.price)!.onChangeText!('10');
    const input = form().find(label)!;
    input.onChangeText!('1000000'.slice(0, input.maxLength));
    expect(form().find(label)?.error).toBe(pl.products.stockInvalid);
    expect(primary().disabled).toBe(true);
    form().find(label)!.onChangeText!('100000');
    expect(primary().disabled).toBe(false);
  },
);
