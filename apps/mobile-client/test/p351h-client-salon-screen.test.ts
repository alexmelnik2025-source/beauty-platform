import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StyleSheet, Text } from 'react-native';
import { afterEach, expect, it, vi } from 'vitest';
import type { ClientApi, PublicLocation } from '../src/api';
import { pl as t } from '../src/locales/pl';
import { SalonScreen } from '../src/screens/SalonScreen';

vi.mock('react-native', async () => {
  const native = await vi.importActual<typeof import('react-native')>('react-native-web');
  return {
    ...native,
    useWindowDimensions: () => ({ width: 320, height: 640, fontScale: 2 }),
    Text: vi.fn((props: ComponentProps<typeof Text>) => createElement(native.Text, props)),
  };
});
vi.mock('../src/screens/useLargeText', () => vi.importActual('../src/screens/useLargeText.native'));
vi.mock('../src/screens/SalonReviews', () => ({ SalonReviews: () => null }));
vi.mock('../src/screens/NearbySalons', () => ({ NearbySalons: () => null }));
vi.mock('../src/screens/VoucherCheck', () => ({ VoucherCheck: () => null }));
vi.mock('../src/storage', () => ({
  catalogLanguagesStore: { get: async () => [] },
  tokenStore: {},
}));

// Static rendering skips effects. Run the initial reads and replay their state on the next render.
const effects: Array<() => void | (() => void)> = [];
const state: unknown[] = [];
const write = vi.fn();
let cursor = 0;
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useEffect: (effect: (typeof effects)[number]) => effects.push(effect),
  useState: (initial: unknown) => {
    const index = cursor++;
    if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
    return [
      state[index],
      (next: unknown) => {
        write(next);
        state[index] = typeof next === 'function' ? next(state[index]) : next;
      },
    ];
  },
}));

afterEach(() => {
  effects.length = state.length = 0;
  vi.clearAllMocks();
  vi.useRealTimers();
});

async function openSalon(fields: Record<string, unknown> = {}) {
  vi.useFakeTimers();
  const availability = Promise.withResolvers<Awaited<ReturnType<ClientApi['freeToday']>>>();
  const freeToday = vi.fn<ClientApi['freeToday']>(() => availability.promise);
  const salon = {
    slug: 'studio',
    name: 'Studio',
    staff: [],
    services: [],
    languages: [],
    categories: [],
    ...fields,
  } as unknown as PublicLocation;
  const onViewed = vi.fn();
  const api = {
    salon: async () => salon,
    freeToday,
    salonProducts: async () => ({ products: [] }),
  } as unknown as ClientApi;
  const screen = createElement(SalonScreen, {
    api,
    t,
    locale: 'pl',
    slug: 'studio',
    name: 'Studio',
    signedIn: false,
    onViewed,
    onBack: vi.fn(),
    onBook: vi.fn(),
    onBonuses: vi.fn(),
    onBuyVoucher: vi.fn(),
    onFavoriteChanged: vi.fn(),
    onOpenSalon: vi.fn(),
  });
  const render = () => {
    cursor = 0;
    return renderToStaticMarkup(screen);
  };
  render();
  const cleanup = effects.splice(0).map((effect) => effect());
  await vi.advanceTimersByTimeAsync(0);
  const html = render();
  return {
    html,
    onViewed,
    availability,
    signal: freeToday.mock.calls[0]?.[1]?.signal,
    leave: () => cleanup.forEach((dispose) => dispose?.()),
  };
}

it('keeps the complete address and description scalable at 320px and 200% without photos or services', async () => {
  const addressLine = 'Aleja ' + 'Powstańców Warszawskich '.repeat(6) + '12/34';
  const description = 'Zapraszamy do naszego salonu. '.repeat(30) + 'Wejście od podwórza.';
  const page = await openSalon({
    addressLine,
    postalCode: '00-001',
    city: 'Warszawa',
    description,
    photos: [],
    categories: [{ id: 'empty', name: 'Empty category' }],
  });
  expect(page.html).not.toContain('Empty category');
  expect(page.html).not.toContain('<img');
  expect(page.html).toContain('0 ' + t.salon.countMany);
  for (const value of [addressLine + ', 00-001 Warszawa', description, t.salon.noServices]) {
    const props = vi.mocked(Text).mock.calls.find(([p]) => p.children === value)?.[0];
    expect(props).toBeDefined();
    expect(props?.numberOfLines).toBeUndefined();
    expect(props?.allowFontScaling).not.toBe(false);
    const style = StyleSheet.flatten(props?.style);
    expect(style?.lineHeight).toBeUndefined();
    expect(style?.height).toBeUndefined();
  }
  page.leave();
});

it.each([{ categories: null }, { languages: null }, { services: [{ id: 'cut', name: '  ' }] }])(
  'offers retry and cancels availability for incomplete data %j',
  async (fields) => {
    const page = await openSalon(fields);
    expect(page.html).toContain(t.retry);
    expect(page.html).not.toContain(t.salon.noServices);
    expect(page.onViewed).not.toHaveBeenCalled();
    expect(page.signal?.aborted).toBe(true);
    page.leave();
  },
);

it('ignores late availability after leaving an already loaded salon', async () => {
  const page = await openSalon();
  expect(page.onViewed).toHaveBeenCalledTimes(1);
  expect(page.signal?.aborted).toBe(false);
  page.leave();
  expect(page.signal?.aborted).toBe(true);
  write.mockClear();
  page.availability.resolve({ date: '2026-12-31', staffIds: ['alex'] });
  await vi.advanceTimersByTimeAsync(0);
  expect(write).not.toHaveBeenCalled();
});
