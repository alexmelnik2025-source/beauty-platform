import { expect, it, jest } from '@jest/globals';
import {
  Children,
  isValidElement,
  useEffect,
  useState,
  useMemo,
  useRef,
  type ReactNode,
  type ReactElement,
} from 'react';
import { BusinessApi, type ShopOrders, type ProductList } from '../src/api';
import { pl } from '../src/locales/pl';
import { MyShopScreen } from '../src/screens/MyShopScreen';
import { simpleShopWords } from '../src/screens/simpleShopWords';
import { ShopOrdersScreen } from '../src/screens/ShopOrdersScreen';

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
  useMemo: jest.fn(),
  useCallback: (fn: unknown) => fn,
}));

function setup() {
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  const salon = {
    orgId: 'org',
    locationId: 'loc',
    role: 'owner' as const,
    city: '',
    currency: 'PLN',
    orgName: 'Org',
    locationName: 'Salon',
  };
  const props = {
    api,
    t: pl,
    locale: 'pl' as const,
    salon,
    onBack: jest.fn(),
    canEdit: true,
    timeZone: 'Europe/Warsaw',
    mayFindClients: true,
  };
  return {
    api,
    shop: () => mount(() => MyShopScreen(props)),
    orders: () => {
      const screen = mount(() => ShopOrdersScreen(props));
      const root = screen.render() as ReactElement<typeof props & { canShip: boolean }>;
      const Orders = root.type as (props: typeof root.props) => ReactNode;
      return mount(() => Orders(root.props));
    },
  };
}

// Run screen effects in Node, keeping hook slots until navigation unmounts the screen.
function mount(component: () => ReactNode) {
  const values: unknown[] = [];
  const effects: { deps?: React.DependencyList; cleanup: ReturnType<React.EffectCallback> }[] = [];
  function render() {
    let i = 0,
      e = 0;
    jest.mocked(useState).mockImplementation(<S>(initial?: S | (() => S)) => {
      const slot = i++;
      if (slot === values.length) values.push(initial);
      return [
        values[slot] as S,
        (next: unknown) => {
          values[slot] = typeof next === 'function' ? next(values[slot]) : next;
        },
      ];
    });
    jest
      .mocked(useRef)
      .mockImplementation(
        (initial: unknown) => (values[i++] ??= { current: initial }) as React.RefObject<unknown>,
      );
    jest.mocked(useMemo).mockImplementation(<T>(fn: () => T, deps: React.DependencyList) => {
      const slot = i++;
      const prev = values[slot] as { deps: React.DependencyList; value: T } | undefined;
      if (prev && deps.every((d, k) => d === prev.deps[k])) return prev.value;
      const value = fn();
      values[slot] = { deps, value };
      return value;
    });
    jest.mocked(useEffect).mockImplementation((fn, deps) => {
      const index = e++,
        prev = effects[index];
      if (prev && deps?.every((d, k) => d === prev.deps?.[k])) return;
      prev?.cleanup?.();
      effects[index] = { deps, cleanup: fn() };
    });
    return component();
  }
  return { render, close: () => effects.forEach((effect) => effect.cleanup?.()) };
}

type Control = {
  accessibilityLabel?: string;
  action?: string;
  onHand?: () => void;
  label?: string;
  children?: ReactNode;
  onPress?: () => void;
};
function controls(node: ReactNode): Control[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement<Control>(child) ? [child.props, ...controls(child.props.children)] : [],
  );
}
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
const empty = { currency: 'PLN', orders: [], openCount: 0 };
const o = pl.businessMenu.orders;

it('starts independent reads together and reuses fresh results after remount', async () => {
  const { api, shop, orders } = setup();
  const products = jest
    .spyOn(api, 'products')
    .mockResolvedValue({ products: [], reserved: [], sold30Days: [] } as ProductList);
  const reservations = jest.spyOn(api, 'shopOrders').mockResolvedValue(empty);
  const shipping = jest.spyOn(api, 'shippingOrders').mockResolvedValue({ orders: [] });
  for (let visit = 0; visit < 2; visit++) {
    const inventory = shop();
    inventory.render();
    await flush();
    inventory.close();
    const list = orders();
    list.render();
    expect(reservations).toHaveBeenCalledTimes(1);
    expect(shipping).toHaveBeenCalledTimes(1);
    await flush();
    expect(controls(list.render()).some((c) => c.children === o.emptyOpen)).toBe(true);
    list.close();
  }
  expect(products).toHaveBeenCalledTimes(1);
});

it('ignores a late open response and never reuses it on return', async () => {
  const { api, orders } = setup();
  let finish!: (data: ShopOrders) => void;
  const reads = jest
    .spyOn(api, 'shopOrders')
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValue(empty);
  jest.spyOn(api, 'shippingOrders').mockResolvedValue({ orders: [] });
  const list = orders();
  const select = (label: string) => {
    controls(list.render()).find((c) => c.label === label)!.onPress!();
    list.render();
  };
  select(simpleShopWords.pl.given);
  await flush();
  finish({ ...empty, orders: [{ id: 'old', canHandOver: true } as ShopOrders['orders'][number]] });
  await flush();
  expect(controls(list.render()).some((c) => c.children === o.emptyDone)).toBe(true);
  select(simpleShopWords.pl.waiting);
  await flush();
  expect(controls(list.render()).some((c) => c.children === o.emptyOpen)).toBe(true);
  select(simpleShopWords.pl.given);
  await flush();
  expect(reads.mock.calls.map((call) => call[2])).toEqual(['open', 'done', 'open']);
  list.close();
});

it('keeps the other reservation and its controls intact on handover', async () => {
  const { api, orders } = setup();
  const rows = ['one', 'two'].map(
    (id) =>
      ({
        id,
        // Different clients: the orders of one client share a card.
        appointmentId: 'visit-' + id,
        canHandOver: true,
        totalGrosze: 1000,
      }) as ShopOrders['orders'][number],
  );
  const reads = jest
    .spyOn(api, 'shopOrders')
    .mockResolvedValue({ ...empty, openCount: 2, orders: rows });
  jest.spyOn(api, 'shippingOrders').mockResolvedValue({ orders: [] });
  jest.spyOn(api, 'reservationAction').mockResolvedValue({ reservations: [], toHandGrosze: 0 });
  const list = orders();
  list.render();
  await flush();
  const buttons = () => controls(list.render()).filter((c) => c.action === o.handOver);
  const [first, second] = buttons();
  first!.onPress!();
  expect(buttons()[1]).toBe(second);
  expect(api.reservationAction).not.toHaveBeenCalled();
  controls(list.render()).find((c) => c.onHand)!.onHand!();
  expect(buttons()[1]).toBe(second);
  await flush();
  expect(buttons()).toHaveLength(1);
  expect(buttons()[0]).toBe(second);
  expect(reads).toHaveBeenCalledTimes(1);
  list.close();
});

it('checks an empty catalogue after visiting Base settings', async () => {
  const { api, shop } = setup();
  const products = jest
    .spyOn(api, 'products')
    .mockResolvedValue({ products: [], reserved: [], sold30Days: [] } as ProductList);
  const screen = shop();
  screen.render();
  await flush();
  const { header } = (screen.render() as ReactElement<{ header: ReactNode }>).props;
  controls(header).find((c) => c.label === '⚙ ' + pl.navigation.shopSettingsTab)!.onPress!();
  (screen.render() as ReactElement<{ onBack: () => void }>).props.onBack();
  screen.render();
  await flush();
  expect(products).toHaveBeenCalledTimes(2);
  screen.close();
});
