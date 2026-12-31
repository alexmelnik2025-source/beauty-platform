import { act, createElement, useEffect, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MarketBasket } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { basketParts } from '../src/locales/basketParts';
import { PickupPicker } from '../src/screens/PickupTime';
import { SharedParts } from '../src/screens/market/BasketParts';
import type { SharedBasketView } from '../src/screens/market/useSharedBasket';
import { pickupSchedule, type Schedule } from '../src/screens/pickupOrder';
import { pickupWords } from '../src/screens/pickupWords';
import { marketText } from '../src/shop';

type Control = {
  label?: string;
  a11yLabel?: string;
  accessibilityLabel?: string;
  accessibilityState?: { expanded?: boolean; disabled?: boolean };
  disabled?: boolean;
  onPress: () => void;
  style?: unknown;
  children?: ReactNode;
};
const { controls, texts, views } = vi.hoisted(() => {
  const controls = new Set<Control>();
  const texts = new Set<{ children: ReactNode }>();
  const views = new Set<{ style?: unknown; horizontal?: boolean; children: ReactNode }>();
  return { controls, texts, views };
});

// Track only mounted controls, including when a picker closes or retries.
function observe<P extends { children?: ReactNode }>(mounted: Set<P>, renderChildren = true) {
  return function Observed(props: P) {
    useEffect(() => {
      mounted.add(props);
      return () => {
        mounted.delete(props);
      };
    }, [props]);
    return renderChildren ? props.children : null;
  };
}

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  View: observe(views),
  ScrollView: observe(views),
  Text: observe(texts, false),
  ActivityIndicator: () => null,
}));
vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));
vi.mock('../src/screens/market/ProductCard', () => ({ ProductPhoto: () => null }));
vi.mock('../src/screens/pickupOrder', () => ({ pickupSchedule: vi.fn() }));
vi.mock('../src/ui', () => ({
  colors: {},
  Button: observe(controls),
  Chip: observe(controls),
  Pressable: observe(controls),
  ErrorText: observe(texts, false),
}));

const words = basketParts.pl;
const t = DICTIONARIES.pl;
const timezone = 'Europe/Warsaw';
const slot = { time: '10:15', pickupAt: '2027-01-12T09:15:00.000Z' };
const closed = { date: '2027-01-11', slots: [] };
const available = { timezone, days: [closed, { date: '2027-01-12', slots: [slot] }] };
const schedule = vi.mocked(pickupSchedule);
const pickup = vi.fn();
const change = vi.fn();
function part(slug: string): MarketBasket['parts'][number] {
  return {
    salon: { slug, name: slug, addressLine: '', city: '', postalCode: '' },
    pickup: { at: null, timezone, lapsed: false },
    items: [
      {
        marketOfferId: slug,
        name: 'Oil',
        brand: null,
        variantLabel: null,
        photoId: null,
        seller: slug,
        catalogProductId: null,
        quantity: 1,
        priceGrosze: 500,
        previousPriceGrosze: null,
        totalGrosze: 500,
      },
    ],
    subtotalGrosze: 500,
  };
}
const basket: MarketBasket = {
  revision: 1,
  country: 'PL',
  currency: 'PLN',
  calculation: null,
  totalGrosze: 1000,
  parts: [part('East'), part('West')],
  unavailable: [
    {
      marketOfferId: 'old',
      name: 'Oil',
      salon: 'North',
      quantity: 1,
      reason: 'seller_unavailable',
    },
  ],
};

let root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as Element,
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

async function render(state: Partial<SharedBasketView> = {}) {
  const shared: SharedBasketView = {
    basket,
    ordering: false,
    merging: false,
    busy: false,
    skipped: [],
    unsupported: false,
    actions: { pickup, change } as unknown as SharedBasketView['actions'],
    ...state,
  };
  await act(async () =>
    root.render(
      createElement(SharedParts, { shared, single: false, onOpen: vi.fn(), locale: 'pl', t }),
    ),
  );
}
const when = (salon: string) => [words.when, words.choose, salon].join(', ');
const label = (c: Control) => c.a11yLabel ?? c.accessibilityLabel ?? c.label;
const visible = () => [...texts].map((p) => p.children);
function button(name: string) {
  const matches = [...controls].filter((c) => label(c) === name);
  expect(matches, name).toHaveLength(1);
  return matches[0]!;
}
async function press(name: string, twice = false) {
  const control = button(name);
  expect(control.disabled).toBeFalsy();
  await act(async () => {
    control.onPress();
    if (twice) control.onPress();
  });
}

it('keeps an empty schedule local and retries only that salon at 320px with doubled text', async () => {
  schedule.mockResolvedValueOnce({ timezone, days: [closed] }).mockResolvedValueOnce(available);
  await render();
  expect(schedule).not.toHaveBeenCalled();
  const products = [...views].filter(
    (v) => Array.isArray(v.style) && v.style.some((style) => style?.flexBasis === '100%'),
  );
  expect(products).toHaveLength(2);
  await press(when('West'));
  expect(visible()).toContain(pickupWords.pl.empty);
  expect(button(when('East')).accessibilityState?.expanded).toBe(false);
  expect(button(when('West')).accessibilityState?.expanded).toBe(true);
  await press(t.retry, true);
  expect(schedule.mock.calls.map(([slug]) => slug)).toEqual(['West', 'West']);
  expect(visible()).not.toContain(pickupWords.pl.empty);
  expect([...views].some((v) => v.horizontal)).toBe(true);
  const days = [...controls].filter((c) => c.label && !c.a11yLabel).map(label);
  expect(days).toEqual([expect.stringContaining('12')]);
  await press(days[0]!);
  expect(pickup).not.toHaveBeenCalled();
  expect(
    [...views].some(
      (v) =>
        Array.isArray(v.children) &&
        v.children.some((child) => child?.props?.label === slot.time) &&
        (v.style as { flexWrap?: string })?.flexWrap === 'wrap',
    ),
  ).toBe(true);
  await press(slot.time);
  expect(pickup.mock.calls).toEqual([['West', slot.pickupAt]]);
  await render({ busy: true });
  expect([...controls].map(label)).toContainEqual(expect.stringMatching(/10:15, West$/));
  expect(button(when('East')).accessibilityState?.expanded).toBe(false);
});

it('removes only the closed salon offer and locks every salon during ordering', async () => {
  await render();
  expect(visible()).toContain(words.closed);
  expect([...controls].map(label)).not.toContain(when('North'));
  const remove = marketText.pl.remove + ': Oil, North';
  await press(remove);
  expect(change).toHaveBeenCalledTimes(1);
  const [id, update] = change.mock.calls[0]!;
  expect([id, update(3)]).toEqual(['old', 0]);
  await render({ ordering: true });
  expect(button(remove).disabled).toBe(true);
  for (const salon of ['East', 'West']) {
    expect(button(when(salon)).accessibilityState).toEqual({ disabled: true, expanded: false });
    expect(button(when(salon)).style).toMatchObject({ flexWrap: 'wrap' });
  }
  expect(schedule).not.toHaveBeenCalled();
});

it('ignores a late response after closing one salon while another recovers from a read failure', async () => {
  let finish!: (value: Schedule) => void;
  schedule
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce({ timezone, days: [] });
  await render();
  await press(when('East'));
  await press(when('East'));
  expect(schedule.mock.calls[0]![1]?.aborted).toBe(true);
  await press(when('West'));
  expect(visible()).not.toContain(pickupWords.pl.empty);
  await press(t.retry);
  schedule.mockResolvedValueOnce({ timezone, days: [] });
  await press(when('East'));
  await act(async () => finish(available));
  expect(visible()).toContain(pickupWords.pl.empty);
  expect(schedule.mock.calls.map(([slug]) => slug)).toEqual(['East', 'West', 'West', 'East']);
  expect([...controls].filter((c) => c.label && !c.a11yLabel).map(label)).toEqual([
    t.retry,
    t.retry,
  ]);
});

it('clears a saved time only when the refreshed schedule no longer offers the same instant', async () => {
  const onUnavailable = vi.fn();
  const props = {
    slug: 'east',
    locale: 'pl' as const,
    t,
    busy: false,
    pickupAt: '2027-01-12T10:15:00+01:00',
    onChange: vi.fn(),
    onUnavailable,
    expired: false,
    initialOpen: true,
  };
  schedule.mockResolvedValueOnce(available).mockResolvedValueOnce({ timezone, days: [closed] });
  await act(async () => root.render(createElement(PickupPicker, props)));
  expect(onUnavailable).not.toHaveBeenCalled();
  await act(async () => root.render(createElement(PickupPicker, { ...props, slug: 'west' })));
  expect(onUnavailable).toHaveBeenCalledTimes(1);
  expect(visible()).toEqual(expect.arrayContaining([pickupWords.pl.expired, pickupWords.pl.empty]));
});
