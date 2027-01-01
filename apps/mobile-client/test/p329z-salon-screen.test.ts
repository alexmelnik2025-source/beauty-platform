import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ClientApi, PublicLocation } from '../src/api';
import { pl } from '../src/locales/pl';
import { SalonScreen } from '../src/screens/SalonScreen';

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

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  effects.length = 0;
  vi.useRealTimers();
});

function location(slug: string, fields: Record<string, unknown> = {}) {
  return {
    slug,
    name: slug.toUpperCase(),
    services: [],
    categories: [],
    staff: [],
    languages: [],
    ...fields,
  } as unknown as PublicLocation;
}

function open(
  slug: string,
  response: Promise<PublicLocation>,
  onViewed: (salon: { slug: string; name: string }) => void,
) {
  const salon = vi.fn<ClientApi['salon']>(() => response);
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
      slug,
      name: slug,
      signedIn: false,
      onViewed,
      onBack: vi.fn(),
      onBook: vi.fn(),
      onBonuses: vi.fn(),
      onBuyVoucher: vi.fn(),
      onFavoriteChanged: vi.fn(),
      onOpenSalon: vi.fn(),
    }),
  );
  const cleanup = effects.splice(0).map((effect) => effect());
  return {
    signal: salon.mock.calls[0]?.[1]?.signal,
    close: () => cleanup.forEach((fn) => fn?.()),
  };
}

it.each([
  { slug: null },
  { slug: 'other' },
  { name: '  ' },
  { staff: [null] },
  { staff: [{ id: 'm' }] },
  { services: [null] },
  { services: [{ name: 'Cut' }] },
])('rejects incomplete or unrelated data %j before recording a view', async (fields) => {
  const viewed = vi.fn();
  const page = open('studio', Promise.resolve(location('studio', fields)), viewed);
  await vi.advanceTimersByTimeAsync(0);
  expect(viewed).not.toHaveBeenCalled();
  expect(page.signal?.aborted).toBe(true);
  page.close();
});

it('records only the new salon when the previous request ignores cancellation', async () => {
  const viewed = vi.fn();
  const first = Promise.withResolvers<PublicLocation>();
  const previous = open('first', first.promise, viewed);
  previous.close();
  expect(previous.signal?.aborted).toBe(true);
  const current = open(
    'Second',
    Promise.resolve(
      location('second', {
        staff: [{ id: 'm', displayName: 'Alex' }],
        services: [{ id: 's', name: 'Cut' }],
      }),
    ),
    viewed,
  );
  await vi.advanceTimersByTimeAsync(0);
  expect(viewed).toHaveBeenCalledWith({ slug: 'second', name: 'SECOND' });
  first.resolve(location('first'));
  await vi.advanceTimersByTimeAsync(0);
  expect(viewed).toHaveBeenCalledTimes(1);
  expect(current.signal?.aborted).toBe(false);
  current.close();
});
