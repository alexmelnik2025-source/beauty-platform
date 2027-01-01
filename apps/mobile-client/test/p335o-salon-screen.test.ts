import { createElement as h, type ComponentProps } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import type { ClientApi, PublicLocation } from '../src/api';
import { pl as t } from '../src/locales/pl';
import { SalonGallery, SalonScreen } from '../src/screens/SalonScreen';

vi.mock('react-native', async () => ({
  ...(await vi.importActual('react-native-web')),
  useWindowDimensions: () => ({ width: 320, height: 640, fontScale: 2 }),
}));
vi.mock('../src/screens/useLargeText', () => vi.importActual('../src/screens/useLargeText.native'));
vi.mock('../src/screens/SalonReviews', () => ({ SalonReviews: () => null }));
vi.mock('../src/screens/NearbySalons', () => ({ NearbySalons: () => null }));
vi.mock('../src/screens/VoucherCheck', () => ({ VoucherCheck: () => null }));
vi.mock('../src/storage', () => ({
  catalogLanguagesStore: { get: async () => [] },
  tokenStore: {},
}));

const { effects, state, actions } = vi.hoisted(() => ({
  effects: [] as Array<() => void | (() => void)>,
  state: [] as unknown[],
  actions: new Map<string, () => void>(),
}));
let cursor = 0;
// Replay the screen state after running its effects, since server rendering skips them.
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return {
    ...react,
    useRef: (initial: unknown) => {
      const i = cursor++;
      return (state[i] ??= { current: initial });
    },
    useEffect: (effect: (typeof effects)[number]) => effects.push(effect),
    useState: (initial: unknown) => {
      const i = cursor++;
      if (!(i in state)) state[i] = typeof initial === 'function' ? initial() : initial;
      return [
        state[i],
        (next: unknown) => {
          state[i] = typeof next === 'function' ? next(state[i]) : next;
        },
      ];
    },
  };
});
vi.mock('../src/ui', async (original) => {
  const ui = await original<typeof import('../src/ui')>();
  return {
    ...ui,
    Pressable: (props: ComponentProps<typeof ui.Pressable>) => {
      if (props.accessibilityLabel && props.onPress)
        actions.set(props.accessibilityLabel, props.onPress as () => void);
      return h(ui.Pressable, props);
    },
    Button: (props: ComponentProps<typeof ui.Button>) => {
      actions.set(props.label, props.onPress);
      return h(ui.Button, props);
    },
  };
});
afterEach(() => {
  state.length = effects.length = cursor = 0;
  actions.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const studio = {
  slug: 'studio',
  name: 'Studio',
  languages: [],
  categories: [],
  staff: [],
  services: [],
  photos: [],
} as unknown as PublicLocation;

function page(salon: ClientApi['salon'], addFavorite?: ClientApi['addFavorite']) {
  vi.useFakeTimers();
  const onViewed = vi.fn();
  const api = {
    salon,
    directory: async () => ({ items: [] }),
    salonProducts: async () => ({ products: [] }),
    freeToday: async () => ({ staffIds: [] }),
    favorites: async () => ({ items: [] }),
    addFavorite,
    signedIn: !!addFavorite,
  } as unknown as ClientApi;
  let slug = 'studio';
  const draw = () => {
    cursor = effects.length = 0;
    actions.clear();
    return render(
      h(SalonScreen, {
        api,
        t,
        locale: 'pl',
        slug,
        name: 'Studio',
        signedIn: !!addFavorite,
        onViewed,
        onBack: vi.fn(),
        onBook: vi.fn(),
        onBonuses: vi.fn(),
        onBuyVoucher: vi.fn(),
        onFavoriteChanged: vi.fn(),
        onOpenSalon: vi.fn(),
      }),
    );
  };
  const mount = (next = slug) => {
    slug = next;
    draw();
    const cleanup = effects.splice(0).map((effect) => effect());
    return () => cleanup.forEach((fn) => fn?.());
  };
  return { draw, mount, onViewed };
}
it('keeps only usable slides and announces their actual positions at 320px', () => {
  const gallery = (urls: string[]) =>
    render(
      h(SalonGallery, {
        salon: { name: 'Studio', photos: urls.map((url, i) => ({ url, id: String(i) })) },
        unavailable: t.salon.photoUnavailable,
      }),
    );
  expect(gallery(['//host/a', '/bad path'])).toBe('');
  const html = gallery(['/cover', 'missing', '/room']);
  expect(html).toContain('width:320px');
  expect(html).toContain('aria-label="Studio, 2/2"');
  expect(html).toContain('1/2');
});

it('recovers from incomplete data with an empty salon at double text size', async () => {
  const salon = vi
    .fn<ClientApi['salon']>()
    .mockResolvedValueOnce({ ...studio, staff: null } as unknown as PublicLocation)
    .mockResolvedValueOnce(studio);
  const screen = page(salon);
  const close = screen.mount();
  await vi.advanceTimersByTimeAsync(0);
  expect(screen.onViewed).not.toHaveBeenCalled();
  expect(screen.draw()).toContain(t.retry);
  actions.get(t.retry)!();
  close();
  const finish = screen.mount();
  await vi.advanceTimersByTimeAsync(0);
  expect(salon.mock.calls[1]?.[1]?.refresh).toBe(true);
  const errors = vi.spyOn(console, 'error');
  const html = screen.draw();
  expect(errors).not.toHaveBeenCalledWith(expect.stringContaining('Unexpected text node'));
  expect(html).toContain(t.salon.noServices);
  expect(html).not.toContain(t.salon.photoUnavailable);
  expect(html.match(/<h2[^>]*>[^<]*<\/h2>/g)?.join('')).not.toContain('>' + t.salon.team + '<');
  expect(html).toContain('aria-label="' + t.salon.back + '"');
  expect(html).toContain('aria-label="' + t.salon.book + '"');
  expect(html).toContain('width:60px');
  expect(screen.onViewed).toHaveBeenCalledTimes(1);
  finish();
});
it('ignores a late salon response after leaving', async () => {
  const pending = Promise.withResolvers<PublicLocation>();
  const salon = vi.fn<ClientApi['salon']>(() => pending.promise);
  const screen = page(salon);
  const close = screen.mount();
  close();
  pending.resolve(studio);
  await vi.advanceTimersByTimeAsync(0);
  expect(salon.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  expect(screen.onViewed).not.toHaveBeenCalled();
});
it('submits one favorite change on double tap and ignores its late result after cleanup', async () => {
  const pending = Promise.withResolvers<void>();
  const add = vi.fn<ClientApi['addFavorite']>(() => pending.promise);
  const screen = page(async (slug) => ({ ...studio, slug, name: slug }), add);
  const close = screen.mount();
  await vi.advanceTimersByTimeAsync(0);
  screen.draw();
  const press = actions.get(t.favorites.add)!;
  press();
  press();
  expect(add).toHaveBeenCalledTimes(1);
  close();
  const finish = screen.mount('second');
  await vi.advanceTimersByTimeAsync(0);
  expect(screen.draw()).toContain('second');
  pending.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(screen.draw()).toContain('aria-label="' + t.favorites.add + '"');
  finish();
});
