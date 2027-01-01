import {
  Children,
  isValidElement,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { BusinessApi } from '../src/api';
import { pl } from '../src/locales/pl';
import { BusinessNetwork } from '../src/network';
import { MyShopScreen } from '../src/screens/MyShopScreen';
import { StaffShopScreen } from '../src/screens/StaffShopScreen';
import { invalidateSaleStock } from '../src/screens/ProductSalesSection';
import { simpleShopWords } from '../src/screens/simpleShopWords';
import { Button } from '../src/ui';
import { NoticeDayScreen } from '../src/screens/NoticeDayScreen';
import { ShopSettingsScreen } from '../src/screens/ShopSettingsScreen';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: vi.fn(),
  useEffect: vi.fn(),
  useRef: vi.fn(),
  useCallback: vi.fn(),
}));
vi.mock('../src/tabPage', () => ({ useTabPage: () => true }));
vi.mock('../src/screens/ShopOrdersScreen', () => ({ ShopOrdersScreen: () => null }));
vi.mock('../src/screens/ProductListSection', () => ({ ProductListSection: () => null }));
vi.mock('../src/screens/BaseStatusCard', () => ({ BaseStatusCard: () => null }));
vi.mock('../src/screens/ShippingSettingsCard', () => ({ ShippingSettingsCard: () => null }));

const date = '2026-12-22';
const calendar = {
  location: { timezone: 'UTC' },
  appointments: [
    {
      id: 'one',
      date,
      time: '10:00',
      start: date + 'T10:00Z',
      end: date + 'T11:00Z',
      service: { name: 'Cut' },
      customer: { name: 'Anna' },
    },
  ],
};
const inventory = { products: [{ name: 'Original' }], reserved: [{ quantity: 1 }] };
const data = {
  staff: { products: [] },
  products: inventory,
  location: { name: 'Salon' },
  calendar,
};
type Screen = keyof typeof data;

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

function controls(node: ReactNode): {
  label?: string;
  accessibilityLabel?: string;
  onPress?: () => void;
  location?: unknown;
  products?: unknown;
  children?: ReactNode;
}[] {
  return Children.toArray(node).flatMap((child) => {
    if (!isValidElement<{ children?: ReactNode }>(child)) return [];
    return [child.props, ...controls(child.props.children)];
  });
}

async function mount(screen: Screen) {
  vi.useFakeTimers();
  const network = new BusinessNetwork();
  const reads: {
    url: string;
    signal: AbortSignal;
    reply: (body: unknown, status?: number) => void;
  }[] = [];
  const api = new BusinessApi(
    '',
    { get: async () => null, set: async () => {} },
    async (url, init) => {
      if (String(url).includes('/auth/')) return Response.json({ accessToken: 'test' });
      return new Promise<Response>((resolve) =>
        reads.push({
          url: String(url),
          signal: init!.signal!,
          reply: (body, status = 200) => resolve(Response.json(body, { status })),
        }),
      );
    },
    'test',
    network,
  );
  await api.verifyCode({ email: 'a@example.org' }, '123456', 'pl');
  const salon = {
    orgId: 'org',
    locationId: 'loc',
    orgName: 'Org',
    locationName: 'Salon',
    city: '',
    currency: 'PLN',
    role: 'owner' as const,
  };
  const props = {
    api,
    salon,
    t: pl,
    locale: 'pl' as const,
    canEdit: true,
    timeZone: 'Europe/Warsaw',
    mayFindClients: true,
    date,
    onVisit: vi.fn(),
    onBack: () => cleanup?.(),
  };

  // Preserve state and refs across manual renders. Only the first effect loads data.
  const state: unknown[] = [];
  const refs: { current: unknown }[] = [];
  let i = 0,
    r = 0;
  const changed = vi.fn();
  vi.mocked(useState).mockImplementation(
    (initial?: unknown): [unknown, (value: unknown) => void] => {
      const index = i++;
      if (index === state.length) state.push(initial);
      return [
        state[index],
        (value: unknown) => {
          changed();
          state[index] = typeof value === 'function' ? value(state[index]) : value;
        },
      ];
    },
  );
  vi.mocked(useRef).mockImplementation((initial: unknown) => (refs[r++] ??= { current: initial }));
  let callback: Parameters<typeof useCallback>[0] | undefined;
  vi.mocked(useCallback).mockImplementation((fn) => (callback ??= fn));
  let cleanup: ReturnType<React.EffectCallback>;
  let deps: React.DependencyList | undefined;
  function render() {
    i = r = 0;
    vi.mocked(useEffect).mockImplementationOnce((effect, next) => {
      if (deps && next?.every((v, k) => v === deps![k])) return;
      cleanup?.();
      deps = next;
      cleanup = effect();
    });
    if (screen === 'staff') return StaffShopScreen(props);
    if (screen === 'products') return MyShopScreen(props);
    if (screen === 'location') return ShopSettingsScreen(props);
    const content = NoticeDayScreen(props);
    return content.type(content.props);
  }
  const flush = () => vi.advanceTimersByTimeAsync(0);
  render();
  await flush();
  const items = () => {
    const view = render();
    return controls(view.props.header ?? view);
  };
  const press = (label: string) =>
    items().find((item) => item.label === label || item.accessibilityLabel === label)!.onPress!();
  function checkData() {
    if (screen === 'staff') expect(items().find((item) => item.products)?.products).toEqual([]);
    if (screen === 'products') expect(render().props.inventory).toEqual(inventory);
    if (screen === 'location')
      expect(items().find((item) => item.location)?.location).toEqual(data.location);
    if (screen === 'calendar')
      expect(items().map((item) => item.label)).toContain('10:00 Anna · Cut');
    expect(items().map((item) => item.label)).not.toContain(pl.retry);
  }
  return { reads, network, render, items, press, flush, changed, salon, checkData };
}

it.each(['products', 'staff', 'location', 'calendar'] as const)(
  'retries only the stalled %s read through the offline banner',
  async (screen) => {
    const m = await mount(screen);
    await vi.advanceTimersByTimeAsync(31000);
    expect(m.items().map((item) => item.label)).not.toContain(pl.retry);
    if (screen === 'products') expect(m.render().props.loadFailed).toBe(true);
    m.network.snapshot()!.retry!();
    await m.flush();
    m.render();
    await m.flush();
    expect(m.reads).toHaveLength(2);
    expect(m.reads[0]!.signal.aborted).toBe(true);
    expect(m.reads[1]!.url).toBe(m.reads[0]!.url);
    m.reads[1]!.reply(data[screen]);
    await m.flush();
    expect(m.network.snapshot()).toBeNull();
    m.checkData();
  },
);

it.each(['settings', 'orders'])(
  'cancels products on opening %s and keeps edits on return',
  async (tab) => {
    const m = await mount('products');
    m.reads[0]!.reply(inventory);
    await m.flush();
    void m.render().props.onReload();
    await m.flush();
    m.press(tab === 'settings' ? '⚙ ' + pl.navigation.shopSettingsTab : simpleShopWords.pl.hand);
    const other = m.render();
    expect(m.reads[1]!.signal.aborted).toBe(true);
    other.props.onBack();
    m.render();
    await m.flush();
    const edited = [{ name: 'Edited' }];
    m.render().props.onProductsChanged(edited);
    m.reads[2]!.reply(inventory);
    m.reads[1]!.reply(inventory);
    await m.flush();
    expect(m.render().props.inventory.products).toEqual(edited);
  },
);

it('ignores a late response from the previous salon', async () => {
  const m = await mount('location');
  m.salon.locationId = 'next';
  m.render();
  await m.flush();
  expect(m.reads[0]!.signal.aborted).toBe(true);
  expect(m.reads[1]!.url).toMatch(/locations\/next$/);
  m.reads[1]!.reply({ id: 'next' });
  await m.flush();
  m.reads[0]!.reply(data.location);
  await m.flush();
  expect(m.items().find((item) => item.location)?.location).toEqual({ id: 'next' });
});

it.each(['calendar', 'location'] as const)(
  'clears the %s error on inline retry',
  async (screen) => {
    const m = await mount(screen);
    m.reads[0]!.reply({}, 503);
    await m.flush();
    const message = screen === 'calendar' ? pl.notifications.dayLoadError : pl.error.generic;
    expect(m.items().map((item) => item.children)).toContain(message);
    m.press(pl.retry);
    m.render();
    await m.flush();
    m.reads[1]!.reply(data[screen]);
    await m.flush();
    m.checkData();
    expect(m.items().map((item) => item.children)).not.toContain(message);
  },
);

it('does not set state after leaving the notification day', async () => {
  const m = await mount('calendar');
  m.changed.mockClear();
  m.press(pl.notifications.back);
  expect(m.reads[0]!.signal.aborted).toBe(true);
  m.reads[0]!.reply(calendar);
  await m.flush();
  expect(m.changed).not.toHaveBeenCalled();
});

it('keeps the staff retry locked until the catalogue arrives', async () => {
  const m = await mount('staff');
  m.reads[0]!.reply({}, 503);
  await m.flush();
  const retry = m.items().find((item) => item.label === pl.retry)!;
  const button = Button({ label: pl.retry, onPress: retry.onPress! });
  const first = button.props.onPress();
  void button.props.onPress();
  await m.flush();
  expect(m.reads).toHaveLength(2);
  expect(m.reads[1]!.signal.aborted).toBe(false);
  m.reads[1]!.reply(data.staff);
  await first;
  m.checkData();
});

it('keeps the orders reachable when the inventory refresh fails after a handover', async () => {
  const m = await mount('products');
  m.reads[0]!.reply(inventory);
  await m.flush();
  // The number comes from the orders. Here they are not read, so no number is invented from
  // the reserved piece of the inventory.
  const pickup = () =>
    m.items().find((item) => item.accessibilityLabel === simpleShopWords.pl.hand);
  pickup()!.onPress!();
  const orders = m.render();
  invalidateSaleStock(m.salon, true);
  orders.props.onBack();
  m.render();
  await m.flush();
  m.reads[1]!.reply({}, 503);
  await m.flush();
  expect(pickup()).toBeDefined();
  m.press(pl.retry);
  await m.flush();
  m.reads[2]!.reply(inventory);
  await m.flush();
  expect(pickup()).toBeDefined();
});

it('keeps the first calendar retry alive when the same button is pressed twice', async () => {
  const m = await mount('calendar');
  m.reads[0]!.reply({}, 503);
  await m.flush();
  const retry = m.items().find((item) => item.label === pl.retry)!.onPress!;
  retry();
  m.render();
  await m.flush();
  retry();
  m.render();
  await m.flush();
  expect(m.reads).toHaveLength(2);
  expect(m.reads[1]!.signal.aborted).toBe(false);
  m.reads[1]!.reply(calendar);
  await m.flush();
  m.checkData();
});
