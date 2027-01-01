import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode, useLayoutEffect } from 'react';
import { BusinessApi, type OpenVisits } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { OpenVisitsDay } from '../src/screens/OpenVisitsDay';
import { openVisitsWords } from '../src/screens/openVisitsWords';
import type { OpenVisitsState } from '../src/screens/useOpenVisits';
import { UsedProductsRow } from '../src/screens/UsedProductsRow';
import { usedProductsWords } from '../src/screens/usedProductsWords';
import type { VisitSaleProduct } from '../src/stock';

type Control = {
  children?: ReactNode;
  accessibilityLabel?: string;
  accessibilityRole?: string;
  accessibilityState?: { disabled?: boolean; expanded?: boolean };
  'aria-describedby'?: string;
  nativeID?: string;
  role?: string;
  disabled?: boolean;
  onPress?: () => void;
  cardId?: string | null;
  numberOfLines?: number;
  allowFontScaling?: boolean;
};
const controls = new Set<Control>();
function MockControl(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return typeof props.children === 'string' ? null : props.children;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
  View: MockControl,
  ScrollView: MockControl,
  Text: ({ children, ...props }: Control) =>
    createElement(MockControl, {
      ...props,
      children: Array.isArray(children) ? children.join('') : children,
    }),
  Pressable: MockControl,
}));
jest.mock('../src/screens/SaleProductRow', () => ({ ProductPhoto: MockControl }));
const { createRoot } = jest.requireActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {}, innerWidth: 320, innerHeight: 640 },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  root = createRoot({
    nodeType: 11,
    addEventListener: jest.fn(),
    ownerDocument: { addEventListener: jest.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  controls.clear();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});
function button(label: string) {
  const matches = [...controls].filter(
    (c) => c.accessibilityRole === 'button' && c.accessibilityLabel === label,
  );
  expect(matches).toHaveLength(1);
  return matches[0]!;
}
const hasText = (text: string) => [...controls].some((c) => c.children === text);
const words = usedProductsWords.pl;
function productsRow(products: VisitSaleProduct[], disabled = false) {
  const onOpen = jest.fn();
  act(() =>
    root.render(
      createElement(UsedProductsRow, {
        api: new BusinessApi('', { get: async () => null, set: async () => {} }),
        salon: {
          orgId: 'org',
          orgName: 'Org',
          locationId: 'loc',
          locationName: 'Salon',
          city: '',
          role: 'owner',
          currency: 'PLN',
        },
        words,
        products,
        disabled,
        onOpen,
      }),
    ),
  );
  return onOpen;
}

it('keeps the explanation independently reachable when the empty picker is disabled', () => {
  const open = productsRow([], true);
  expect(button(words.title)).toMatchObject({
    disabled: true,
    accessibilityState: { disabled: true },
  });
  expect(hasText('+')).toBe(true);
  const info = () => button(`${words.info}: ${words.title}`);
  expect(info().accessibilityState?.expanded).toBe(false);
  expect(hasText(words.hint)).toBe(false);
  act(() => info().onPress!());
  expect(info().accessibilityState?.expanded).toBe(true);
  const id = info()['aria-describedby'];
  expect(id).toBeTruthy();
  expect([...controls].find((c) => c.nativeID === id)?.children).toBe(words.hint);
  act(() => info().onPress!());
  expect(info()['aria-describedby']).toBeUndefined();
  expect(hasText(words.hint)).toBe(false);
  expect(open).not.toHaveBeenCalled();
});

it('names even out-of-stock products beyond the three previews and clears stale names', () => {
  const names = ['Wax', 'Oil', 'Mask', 'Spray', 'Conditioner '.repeat(12).trim()];
  const products = names.map((name, i): VisitSaleProduct => ({
    id: String(i),
    name,
    active: true,
    priceGrosze: 100,
    stockQuantity: 0,
    reserved: 0,
    lowStockAt: null,
    effectiveLowStockAt: null,
    lowStock: false,
    purchasePriceGrosze: null,
    supplier: null,
    barcode: null,
    inSalonShop: false,
    inMarketplace: false,
    catalogProductId: i === 1 ? null : String(i),
  }));
  const open = productsRow(products);
  expect([...controls].filter((c) => 'cardId' in c).map((c) => c.cardId)).toEqual(['0', null, '2']);
  expect(hasText('+2')).toBe(true);
  const label = [words.title, ...names].join(' · ');
  button(label).onPress!();
  expect(open).toHaveBeenCalledTimes(1);
  productsRow([]);
  expect([...controls].some((c) => c.accessibilityLabel === label || 'cardId' in c)).toBe(false);
  expect(hasText('+2')).toBe(false);
  expect(button(words.title).disabled).toBe(false);
});

const t = DICTIONARIES.pl;
const w = openVisitsWords.pl;
const date = '2027-01-01';
const visit = {
  date,
  time: '11:05',
  appointmentId: 'a',
  customerName: '  ',
  serviceName: 'Long service '.repeat(10).trim(),
  staffName: 'Eva',
};
function day() {
  const onQueue = jest.fn();
  const onVisit = jest.fn();
  const onBack = jest.fn();
  const load = jest.fn<OpenVisitsState['load']>();
  function render(list: OpenVisits, loading = false) {
    act(() =>
      root.render(
        createElement(OpenVisitsDay, {
          state: { list, loading, failure: null, load, more: undefined },
          date,
          staff: null,
          t,
          locale: 'pl',
          showStaff: false,
          offset: { current: 0 },
          onStaff: jest.fn(),
          onQueue,
          onVisit,
          onBack,
        }),
      ),
    );
  }
  return { render, onQueue, onVisit, onBack, load };
}
const page = { total: 1, days: [{ date, count: 1 }], visits: [visit] };

it('removes the count and queue when only a different day remains after refresh', () => {
  const { render, onBack } = day();
  render(page);
  button(w.queue);
  const other = '2026-12-31';
  render({ total: 1, days: [{ date: other, count: 1 }], visits: [{ ...visit, date: other }] });
  expect(
    [...controls].filter(
      (c) => c.role === 'listitem' || c.role === 'status' || c.accessibilityLabel === w.queue,
    ),
  ).toHaveLength(0);
  button(`‹ ${t.notifications.openVisits.title}`).onPress!();
  expect(onBack).toHaveBeenCalledTimes(1);
});

it('replaces loading with retry for a day with a count but no rows and recovers', () => {
  const { render, load } = day();
  const missing = { ...page, visits: [] };
  const retry = `${t.retry}: ${t.notifications.openVisits.title}`;
  render(missing, true);
  expect(
    [...controls].some(
      (c) => c.accessibilityRole === 'progressbar' && c.accessibilityLabel === t.loading,
    ),
  ).toBe(true);
  expect([...controls].some((c) => c.accessibilityLabel === retry)).toBe(false);
  render(missing);
  expect(hasText(t.notifications.openVisits.loadError)).toBe(true);
  expect(
    [...controls].some(
      (c) => c.accessibilityLabel === w.queue || c.accessibilityRole === 'progressbar',
    ),
  ).toBe(false);
  button(retry).onPress!();
  expect(load).toHaveBeenCalledTimes(1);
  render(page);
  expect([...controls].some((c) => c.accessibilityLabel === retry)).toBe(false);
  expect(hasText(t.notifications.openVisits.loadError)).toBe(false);
  button(w.queue);
});

it('announces a walk-in without the specialist and locks both actions after starting a partial queue', () => {
  const { render, onQueue, onVisit } = day();
  render({
    total: 2,
    days: [{ date, count: 2 }],
    visits: [visit, { ...visit, appointmentId: '' }],
  });
  const row = button(`${visit.time}, ${t.day.walkIn}, ${visit.serviceName}`);
  const details = [...controls].find((c) => c.children === visit.serviceName);
  expect(details).toBeDefined();
  expect(details?.numberOfLines).toBeUndefined();
  expect(details?.allowFontScaling).not.toBe(false);
  const queue = button(w.queue);
  queue.onPress!();
  queue.onPress!();
  row.onPress!();
  expect(onQueue.mock.calls).toEqual([[[visit]]]);
  expect(onVisit).not.toHaveBeenCalled();
});
