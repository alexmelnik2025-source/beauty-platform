import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { SalonGallery, SalonScreen } from '../src/screens/SalonScreen';
import { pl } from '../src/locales/pl';
import type { ClientApi, PublicLocation } from '../src/api';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/storage', () => ({
  catalogLanguagesStore: { get: async () => [] },
  tokenStore: {},
}));
const { effects } = vi.hoisted(() => ({ effects: [] as Array<() => void | (() => void)> }));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useEffect: (effect: () => void) => effects.push(effect),
}));

afterEach(() => {
  effects.length = 0;
  vi.useRealTimers();
});

function gallery(photos: unknown) {
  return renderToStaticMarkup(
    createElement(SalonGallery, {
      salon: { name: 'Studio', photos: photos as PublicLocation['photos'] },
    }),
  );
}

it('numbers only usable photos when the response contains gaps', () => {
  const html = gallery([
    null,
    { id: 'a', url: '/a' },
    { id: 'empty', url: ' ' },
    { id: 'b', url: '/b' },
  ]);
  expect(html).toContain('aria-label="Studio, 2/2"');
  expect(gallery({ length: 1 })).toBe('');
});

function openSalon(salon: ClientApi['salon']) {
  const onViewed = vi.fn();
  const api = {
    salon,
    freeToday: async () => ({ staffIds: [] }),
    salonProducts: async () => ({ products: [] }),
  } as unknown as ClientApi;
  renderToStaticMarkup(
    createElement(SalonScreen, {
      api,
      t: pl,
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
    } satisfies ComponentProps<typeof SalonScreen>),
  );
  const cleanup = effects.map((effect) => effect());
  return { onViewed, close: () => cleanup.forEach((fn) => fn?.()) };
}

const studio = {
  slug: 'studio',
  name: 'Studio',
  staff: [],
  categories: [],
  languages: [],
  services: [],
} as unknown as PublicLocation;

it('aborts a stalled read and ignores its late result', async () => {
  vi.useFakeTimers();
  const response = Promise.withResolvers<PublicLocation>();
  const read = vi.fn<ClientApi['salon']>(() => response.promise);
  const page = openSalon(read);
  await vi.advanceTimersByTimeAsync(30000);
  expect(read.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  response.resolve(studio);
  await vi.advanceTimersByTimeAsync(0);
  expect(page.onViewed).not.toHaveBeenCalled();
  page.close();
});

it.each(['services', 'staff', 'categories', 'languages'])(
  'rejects a missing %s list before recording a view but accepts an empty one',
  async (field) => {
    vi.useFakeTimers();
    const bad = openSalon(async () => ({ ...studio, [field]: null }) as unknown as PublicLocation);
    await vi.advanceTimersByTimeAsync(0);
    expect(bad.onViewed).not.toHaveBeenCalled();
    bad.close();
    effects.length = 0;
    const good = openSalon(async () => studio);
    await vi.advanceTimersByTimeAsync(0);
    expect(good.onViewed).toHaveBeenCalledWith({ slug: 'studio', name: 'Studio' });
    good.close();
  },
);
