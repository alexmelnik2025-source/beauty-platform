import { act, createElement as h, type ReactNode, type RefObject } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Text, TextInput } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ClientApi } from '../src/api';
import { pl as t } from '../src/locales/pl';
import { HomeCategories } from '../src/screens/home/HomeCategories';
import { HomeSalonCard } from '../src/screens/home/HomeSalonCard';
import { LocationPill } from '../src/screens/home/LocationPill';
import { NearbySalons } from '../src/screens/NearbySalons';

vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));
vi.mock('../src/screens/home/homePosition', () => ({ savedPlaces: async () => [] }));
vi.mock('../src/screens/home/icons/LocationArrow', () => ({ LocationArrow: () => null }));
vi.mock('react-native', () => {
  const wrap = ({ children }: { children: ReactNode }) => children;
  return {
    Platform: { OS: 'web' },
    StyleSheet: { create: (styles: unknown) => styles },
    PanResponder: { create: () => ({}) },
    useWindowDimensions: () => ({ width: 320, height: 568, fontScale: 2 }),
    View: wrap,
    Modal: wrap,
    ScrollView: wrap,
    KeyboardAvoidingView: wrap,
    Image: () => null,
    Text: vi.fn(() => null),
    TextInput: vi.fn(() => null),
  };
});
let measure: () => void;
const buttons = new Map<string, () => void>();
vi.mock('../src/ui', () => ({
  colors: {},
  Card: ({ children }: { children: ReactNode }) => children,
  Pressable: ({
    ref,
    accessibilityLabel,
    onPress,
    children,
  }: {
    ref?: RefObject<unknown>;
    accessibilityLabel?: string;
    onPress: () => void;
    children: ReactNode;
  }) => {
    if (ref)
      ref.current = {
        measureInWindow: (cb: (...args: number[]) => void) => {
          measure = () => cb(0, 40, 120, 44);
        },
      };
    buttons.set(accessibilityLabel ?? 'nearby', onPress);
    return children;
  },
}));

let root: Root;
beforeEach(() => {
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
  vi.clearAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const name = 'Studio '.repeat(20).trim();
const common = { t, locale: 'pl' as const };
function twice(label: string) {
  const press = buttons.get(label)!;
  press();
  press();
}

it('opens a long named card once without blocking a separate favorite tap', async () => {
  const onOpen = vi.fn();
  const onFavorite = vi.fn();
  await act(async () =>
    root.render(
      h(HomeSalonCard, {
        ...common,
        salon: { name, slug: 'studio' },
        variant: 'recent',
        onOpen,
        saved: false,
        onFavorite,
      }),
    ),
  );
  twice(name);
  buttons.get(t.favorites.add)!();
  expect(onOpen).toHaveBeenCalledTimes(1);
  expect(onFavorite).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(500);
  buttons.get(name)!();
  expect(onOpen).toHaveBeenCalledTimes(2);
});

it('keeps the full category label at 320px and 200% and searches once', async () => {
  const onSearch = vi.fn();
  await act(async () =>
    root.render(
      h(HomeCategories, {
        t: { ...t, specialty: { ...t.specialty, barber: name } },
        onSearch,
      }),
    ),
  );
  twice(name);
  expect(onSearch).toHaveBeenCalledExactlyOnceWith('barber');
  expect(vi.mocked(Text).mock.calls.find(([p]) => p.children === name)?.[0]).toMatchObject({
    children: name,
  });
});

const directory = vi.fn();
const api = { directory } as unknown as ClientApi;
it('hides empty neighbours and ignores a late response after leaving without GPS', async () => {
  let finish!: () => void;
  directory.mockResolvedValueOnce({ items: [] }).mockReturnValueOnce(
    new Promise((resolve) => {
      finish = () => resolve({ items: [{ name, slug: 'other', distanceKm: 1 }] });
    }),
  );
  for (const slug of ['a', 'b']) {
    await act(async () => root.render(h(NearbySalons, { ...common, api, slug, onOpen: vi.fn() })));
    expect(buttons.size).toBe(0);
  }
  const { signal } = directory.mock.lastCall![1];
  await act(async () => root.render(null));
  expect(signal.aborted).toBe(true);
  await act(async () => finish());
  expect(buttons.size).toBe(0);
});

async function startPicker() {
  const onOpenChange = vi.fn();
  const onRefresh = vi.fn();
  await act(async () =>
    root.render(
      h(LocationPill, {
        ...common,
        api,
        name,
        manual: true,
        gps: null,
        onSelect: vi.fn(),
        onOpenChange,
        onRefresh,
      }),
    ),
  );
  buttons.get('Lokalizacja: ' + name + ', zmień')!();
  return { onOpenChange, onRefresh };
}

it('does not report an open picker when measurement finishes after unmount', async () => {
  const { onOpenChange } = await startPicker();
  await act(async () => root.render(null));
  measure();
  expect(onOpenChange).not.toHaveBeenCalled();
});

it('requests location once on double tap without GPS', async () => {
  const { onRefresh } = await startPicker();
  await act(async () => measure());
  await act(async () => twice('nearby'));
  expect(onRefresh).toHaveBeenCalledTimes(1);
});

it.each([{ items: [] }, { items: null }, {}])('shows no matches for %j', async (response) => {
  directory.mockResolvedValueOnce(response);
  await startPicker();
  await act(async () => measure());
  await act(async () => vi.mocked(TextInput).mock.lastCall![0].onChangeText!('abc'));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(220);
  });
  expect(vi.mocked(Text).mock.calls.some(([p]) => p.children === t.catalog.noMatch)).toBe(true);
});
