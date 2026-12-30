import { act, createElement as h, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Image, Text, View } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { DirectorySalon } from '../src/api';
import { API_URL } from '../src/config';
import { ru } from '../src/locales/ru';
import { HomeIcon } from '../src/screens/home/HomeIcon';
import { HomeSalonCard } from '../src/screens/home/HomeSalonCard';
import { Pressable } from '../src/ui';

vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));
vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  Image: vi.fn(() => null),
  Text: vi.fn(() => null),
  View: vi.fn(({ children }: { children: ReactNode }) => children),
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Pressable: vi.fn(({ children }: { children: ReactNode }) => children),
}));

const salon = { name: 'Студия красоты '.repeat(10).trim(), slug: 'studio' };
const onOpen = vi.fn();
const onFavorite = vi.fn();
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.clearAllMocks();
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
});

function render(details?: Record<string, unknown>, saving = false) {
  return act(async () =>
    root.render(
      h(HomeSalonCard, {
        salon,
        details: details as DirectorySalon,
        variant: 'recommended',
        locale: 'ru',
        t: ru,
        onOpen,
        onFavorite,
        saved: true,
        saving,
      }),
    ),
  );
}

it.each([undefined, null, '', '   ', 42])(
  'uses the full name for missing photo %j at 320px and 200%%',
  async (photoUrl) => {
    await render({ photoUrl, city: '  Минск ', addressLine: null, specialties: [null], rating: 5 });
    expect(Image).not.toHaveBeenCalled();
    expect(vi.mocked(View).mock.calls[0]![0].style).toEqual({ width: 280 });
    const names = vi.mocked(Text).mock.calls.filter(([p]) => p.children === salon.name);
    expect(names).toHaveLength(2);
    for (const [p] of names) expect(p.numberOfLines).toBeUndefined();
    expect(vi.mocked(Pressable).mock.calls[0]![0]).toMatchObject({
      accessibilityLabel: salon.name,
      accessibilityHint: 'Минск',
    });
  },
);

it('keeps opening separate from the pending favorite with no details', async () => {
  await render();
  const [open, favorite] = vi.mocked(Pressable).mock.calls.map(([p]) => p);
  expect(favorite).toMatchObject({
    accessibilityLabel: ru.favorites.remove + ': ' + salon.name,
    accessibilityState: { selected: true },
  });
  favorite!.onPress!({} as never);
  await render(undefined, true);
  expect(vi.mocked(Pressable).mock.lastCall![0].disabled).toBe(true);
  open!.onPress!({} as never);
  expect(onFavorite).toHaveBeenCalledTimes(1);
  expect(onOpen).toHaveBeenCalledWith(salon);
});

it('ignores a late failure of the previous photo after the current photo failed', async () => {
  await render({ photoUrl: '/old.jpg' });
  const old = vi.mocked(Image).mock.lastCall![0];
  await render({ photoUrl: '/new.jpg' });
  const current = vi.mocked(Image).mock.lastCall![0];
  expect(current).toMatchObject({
    source: { uri: API_URL + '/new.jpg' },
    accessible: false,
    'aria-hidden': true,
  });
  vi.clearAllMocks();
  await act(async () => current.onError!({} as never));
  expect(vi.mocked(Text).mock.calls.some(([p]) => p.children === salon.name)).toBe(true);
  await act(async () => old.onError!({} as never));
  expect(Image).not.toHaveBeenCalled();
  await render({ photoUrl: '/third.jpg' });
  const third = vi.mocked(Image).mock.lastCall![0];
  expect(third.source).toEqual({ uri: API_URL + '/third.jpg' });
  await act(async () => root.render(null));
  await act(async () => third.onError!({} as never));
  expect(Image).toHaveBeenCalledTimes(1);
});

it('keeps both default and resized home icons decorative', async () => {
  await act(async () => root.render(h(HomeIcon, { name: 'search' })));
  await act(async () => root.render(h(HomeIcon, { name: 'location', size: 20 })));
  for (const [index, size] of [32, 20].entries()) {
    expect(vi.mocked(Image).mock.calls[index]![0]).toMatchObject({
      accessible: false,
      'aria-hidden': true,
      style: { width: size, height: size },
    });
  }
});
