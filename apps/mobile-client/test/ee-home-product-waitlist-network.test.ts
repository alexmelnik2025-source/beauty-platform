import { act, createElement, useEffect, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, type ClientApi, type PublicLocation, type ShopProduct } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { HomeScreen } from '../src/screens/HomeScreen';
import { MarketProduct } from '../src/screens/market/MarketProduct';
import { marketWords } from '../src/screens/marketWords';
import { WaitlistPanel } from '../src/screens/WaitlistPanel';

const buttons = new Map<string, () => void>();
const text = vi.fn();
let resume: (state: string) => void;
let favorite: () => void;
let saved: boolean;
let enterName: (value: string) => void;
let limited: (value: boolean) => void;
let joined: boolean;
const nearby = new Set<string>();
const wrap = ({ children }: { children: ReactNode }) => children;
vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  StyleSheet: { create: (s: unknown) => s },
  AppState: {
    addEventListener: (_: string, handler: typeof resume) => {
      resume = handler;
      return { remove: vi.fn() };
    },
  },
  View: (p: Parameters<typeof wrap>[0]) => wrap(p),
  ScrollView: (p: Parameters<typeof wrap>[0]) => wrap(p),
  Text: ({ children }: { children: ReactNode }) => {
    text(children);
    return null;
  },
  Switch: ({ onValueChange }: { onValueChange: typeof limited }) => {
    limited = onValueChange;
    return null;
  },
}));
vi.mock('../src/screens/home/HomeSalonCard', () => ({
  HomeSalonCard: (p: {
    variant: string;
    salon: { slug: string };
    saved: boolean;
    onFavorite: () => void;
  }) => {
    useEffect(() => {
      if (p.variant === 'recommended') {
        favorite = p.onFavorite;
        saved = p.saved;
      }
      if (p.variant !== 'nearby') return;
      nearby.add(p.salon.slug);
      return () => {
        nearby.delete(p.salon.slug);
      };
    });
    return null;
  },
}));
vi.mock('../src/screens/home/HomeCategories', () => ({ HomeCategories: () => null }));
vi.mock('../src/screens/home/HomeIcon', () => ({ HomeIcon: () => null }));
vi.mock('../src/screens/home/LocationPill', () => ({ LocationPill: () => null }));
vi.mock('../src/screens/home/homePosition', () => ({
  homePosition: async () => ({ latitude: 52, longitude: 21 }),
}));
vi.mock('../src/screens/home/homeDistrict', () => ({ homeDistrict: async () => null }));
vi.mock('../src/clientLocation', () => ({
  clientLocation: async () => ({ latitude: 52, longitude: 21 }),
}));
vi.mock('../src/OpenNow', () => ({ OpenNow: () => null }));
vi.mock('../src/screens/market/ProductCard', () => ({
  Heart: () => null,
  ProductPhoto: () => null,
  productType: () => '',
}));
vi.mock('../src/screens/market/OldPrice', () => ({ OldPrice: () => null }));
vi.mock('../src/KeyboardSafe', () => ({
  KeyboardSafe: (p: Parameters<typeof wrap>[0]) => wrap(p),
}));
vi.mock('../src/FormFeedback', () => ({
  FieldGroup: (p: Parameters<typeof wrap>[0]) => wrap(p),
  FormFeedback: ({ failure }: { failure?: { retry?: () => void } }) => {
    if (failure?.retry) buttons.set('retry', failure.retry);
    return null;
  },
}));
vi.mock('../src/ui', () => {
  function button(p: {
    label?: string;
    accessibilityLabel?: string;
    onPress: () => void;
    disabled: boolean;
    children: ReactNode;
    'aria-pressed': boolean;
  }) {
    const name = p.label ?? p.accessibilityLabel;
    useEffect(() => {
      if (!name) return;
      if (name.startsWith(t.waitlist.wait + ':')) joined = p['aria-pressed'];
      if (!p.disabled) buttons.set(name, p.onPress);
      return () => {
        buttons.delete(name);
      };
    });
    return p.children ?? null;
  }
  return {
    switchTouchTarget: {},
    colors: {},
    Button: button,
    Chip: button,
    Pressable: button,
    Heading: () => null,
    ErrorText: () => null,
    useProductSurface: () => ({}),
    FieldInput: ({ onChangeText }: { onChangeText: typeof enterName }) => {
      enterName = onChangeText;
      return null;
    },
  };
});
const t = DICTIONARIES.pl;
const salon = { slug: 'studio', name: 'Studio', city: 'Warszawa' };
const offline = new TypeError('lost');
const never = new Promise<never>(() => {});
const list = (slug: string, distanceKm = 1) => ({ items: [{ ...salon, slug, distanceKm }] });
function client() {
  return {
    signedIn: true,
    directory: vi.fn().mockResolvedValue(list('studio')),
    favorites: vi.fn().mockResolvedValue({ items: [] }),
    addFavorite: vi.fn(),
    salon: vi.fn().mockReturnValue(never),
    waitlist: vi.fn(),
    joinWaitlist: vi.fn(),
  };
}
let mock: ReturnType<typeof client>;
let api: ClientApi;
let root: Root;
beforeEach(() => {
  mock = client();
  api = mock as unknown as ClientApi;
  vi.useFakeTimers();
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
  buttons.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});
async function tap(action: () => void, twice = false) {
  await act(async () => {
    action();
    if (twice) action();
  });
}
function press(label: string) {
  return tap(buttons.get(label)!);
}
function expire() {
  return act(async () => {
    await vi.advanceTimersByTimeAsync(30001);
  });
}
const noop = () => {};
function home() {
  return act(async () =>
    root.render(
      createElement(HomeScreen, {
        api,
        t,
        locale: 'pl',
        active: true,
        visible: true,
        recent: [],
        onSearch: noop,
        onOpen: noop,
        onClear: noop,
        onOpenNow: noop,
        onBestRated: noop,
      }),
    ),
  );
}
it('aborts expired nearby reads, clears old cards and ignores late replies after resume', async () => {
  let resolve!: (value: unknown) => void;
  mock.directory
    .mockResolvedValueOnce(list('studio'))
    .mockResolvedValueOnce(list('first'))
    .mockReturnValueOnce(never)
    .mockReturnValueOnce(
      new Promise((r) => {
        resolve = r;
      }),
    )
    .mockResolvedValueOnce(list('latest'));
  await home();
  expect([...nearby]).toEqual(['first']);
  await tap(() => resume('active'));
  await expire();
  expect(mock.directory.mock.calls[2]![1].signal.aborted).toBe(true);
  expect(nearby.size).toBe(0);
  await tap(() => resume('active'));
  await tap(() => resume('active'));
  await tap(() => resolve(list('late')));
  expect([...nearby]).toEqual(['latest']);
});
it('reconciles one lost save even after a double tap', async () => {
  mock.addFavorite.mockRejectedValue(offline);
  await home();
  mock.favorites.mockResolvedValue(list('studio'));
  await tap(favorite, true);
  expect(mock.addFavorite).toHaveBeenCalledTimes(1);
  expect(mock.favorites).toHaveBeenCalledTimes(2);
  expect(saved).toBe(true);
});
it('does not re-read a rejected save or apply a previous session’s late success', async () => {
  let finish!: () => void;
  mock.addFavorite.mockRejectedValueOnce(new ApiError(400, 'invalid')).mockReturnValueOnce(
    new Promise<void>((r) => {
      finish = r;
    }),
  );
  await home();
  await tap(favorite);
  expect(mock.favorites).toHaveBeenCalledTimes(1);
  await tap(favorite);
  mock.signedIn = false;
  await home();
  mock.signedIn = true;
  await home();
  await tap(finish);
  expect(saved).toBe(false);
});
const words = marketWords.pl;
async function product() {
  const offers = ['S', 'L'].flatMap((variantLabel) =>
    ['A', 'B'].map((slug) => ({
      productId: slug + variantLabel,
      variantLabel,
      salon: { ...salon, slug, name: slug },
      available: true,
      currency: 'PLN',
      priceGrosze: 100,
    })),
  );
  await act(async () =>
    root.render(
      createElement(MarketProduct, {
        api,
        t,
        locale: 'pl',
        product: { name: 'Oil', offers } as ShopProduct,
        initialOfferId: 'AS',
        basket: new Map(),
        saved: false,
        onSave: noop,
        onAdd: noop,
        onOpenSalon: noop,
        onBack: noop,
        onDelivery: noop,
      }),
    ),
  );
}
it('times out addresses and distances and allows another nearest sort', async () => {
  mock.directory.mockReturnValue(never);
  await product();
  await press(words.nearest);
  await expire();
  for (const read of [mock.salon, mock.directory]) {
    expect(read).toHaveBeenCalledTimes(2);
    for (const [, options] of read.mock.calls) expect(options.signal.aborted).toBe(true);
  }
  expect(text).toHaveBeenCalledWith(words.noDistance);
  expect(buttons.has(words.nearest)).toBe(true);
});
it('cancels distance reads on size and order changes and keeps the new nearest first', async () => {
  let late!: (value: unknown) => void;
  mock.directory
    .mockReturnValueOnce(
      new Promise((r) => {
        late = r;
      }),
    )
    .mockResolvedValueOnce(list('B', 4))
    .mockResolvedValueOnce(list('A', 3))
    .mockResolvedValueOnce(list('B', 1))
    .mockReturnValue(never);
  await product();
  await press(words.nearest);
  text.mockClear();
  await press('L');
  expect(mock.directory.mock.calls[0]![1].signal.aborted).toBe(true);
  await tap(() => late(list('A', 1)));
  expect(
    text.mock.calls
      .flat()
      .filter((x) => x === 'A' || x === 'B')
      .slice(-2),
  ).toEqual(['B', 'A']);
  await press('S');
  await press(words.cheapest);
  expect(mock.directory.mock.calls[4]![1].signal.aborted).toBe(true);
});
const date = '2027-01-12';
const entry = {
  salon,
  serviceId: 'cut',
  staffId: null,
  date,
  status: 'waiting',
  windowFrom: '12:00',
  windowTo: '19:00',
};
async function panel(serviceId = 'cut', staffId?: string) {
  await act(async () =>
    root.render(
      createElement(WaitlistPanel, {
        api,
        t,
        locale: 'pl',
        salon: salon as PublicLocation,
        serviceId,
        staffId,
        signedIn: true,
        duration: 30,
        days: new Map([[date, { durationMinutes: 30, slots: [] }]]),
      }),
    ),
  );
}
async function start() {
  await panel();
  await press(t.waitlist.open);
  await tap(() => {
    enterName('Anna');
    limited(true);
  });
  const day = [...buttons.keys()].find((k) => k.startsWith(t.waitlist.wait + ':'))!;
  await tap(buttons.get(day)!, true);
  expect(mock.joinWaitlist).toHaveBeenCalledTimes(1);
  return day;
}
it('checks the saved window again after a failed read without another join', async () => {
  mock.joinWaitlist.mockRejectedValue(offline);
  mock.waitlist.mockRejectedValueOnce(offline).mockResolvedValueOnce({ items: [entry] });
  await start();
  await press('retry');
  expect(joined).toBe(false);
  await press('retry');
  expect(mock.joinWaitlist).toHaveBeenCalledTimes(1);
  expect(joined).toBe(true);
});
it('retries a lost join when only another window or specialist was saved', async () => {
  mock.joinWaitlist.mockRejectedValueOnce(offline).mockResolvedValueOnce({});
  mock.waitlist.mockResolvedValue({
    items: [
      { ...entry, windowTo: '14:00' },
      { ...entry, staffId: 'other' },
    ],
  });
  await start();
  await press('retry');
  expect(mock.waitlist).toHaveBeenCalledTimes(1);
  expect(mock.joinWaitlist).toHaveBeenCalledTimes(2);
  expect(joined).toBe(true);
});
it.each([
  ['cut', 'ola'],
  ['color', undefined],
])('ignores a late join after switching to %s / %s', async (service, staff) => {
  let finish!: (value: unknown) => void;
  mock.joinWaitlist
    .mockReturnValueOnce(
      new Promise((r) => {
        finish = r;
      }),
    )
    .mockReturnValue(never);
  const day = await start();
  await panel(service, staff);
  await press(day);
  await tap(() => finish({}));
  expect(joined).toBe(false);
  expect(buttons.has(day)).toBe(false);
});

it('stops marking the old hours after a confirmed change even if the status read fails', async () => {
  mock.joinWaitlist
    .mockResolvedValueOnce({ alreadyWaiting: false })
    .mockResolvedValueOnce({ alreadyWaiting: true });
  mock.waitlist
    .mockRejectedValueOnce(offline)
    .mockResolvedValueOnce({ items: [{ ...entry, windowFrom: null, windowTo: null }] });
  const day = await start();
  expect(joined).toBe(true);
  await tap(() => limited(false));
  await press(day);
  await tap(() => limited(true));
  expect(joined).toBe(false);
  await tap(() => limited(false));
  await press(day);
  expect(joined).toBe(true);
  expect(mock.joinWaitlist).toHaveBeenCalledTimes(2);
});

it('does not mistake an old notification for a saved change to the active window', async () => {
  mock.joinWaitlist.mockRejectedValueOnce(offline).mockResolvedValueOnce({ alreadyWaiting: true });
  mock.waitlist
    .mockResolvedValueOnce({
      items: [
        { ...entry, status: 'notified' },
        { ...entry, windowFrom: null, windowTo: null },
      ],
    })
    .mockResolvedValueOnce({ items: [entry] });
  await start();
  await press('retry');
  expect(mock.joinWaitlist).toHaveBeenCalledTimes(2);
  expect(joined).toBe(true);
});
