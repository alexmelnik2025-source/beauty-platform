import {
  Children,
  isValidElement,
  act,
  createElement,
  useLayoutEffect,
  type ReactNode,
  type RefObject,
} from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientApi, type DirectorySalon } from '../src/api';
import { clientLocation } from '../src/clientLocation';
import { DICTIONARIES } from '../src/i18n';
import type { Place } from '../src/location';
import { mapWords } from '../src/mapWords';
import { SalonMap } from '../src/SalonMap';
import { NearbySalons } from '../src/screens/NearbySalons';
import { LocationPill } from '../src/screens/home/LocationPill';
import { placeWords } from '../src/screens/home/placeWords';

vi.mock('../src/clientLocation', () => ({ clientLocation: vi.fn() }));
vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));
vi.mock('../src/screens/home/icons/LocationArrow', () => ({ LocationArrow: () => null }));
vi.mock('../src/screens/home/homePosition', () => ({
  savedPlaces: async () => ['Kraków'],
  savePlaces: vi.fn(),
}));

type Props = {
  children?: ReactNode;
  ref?: RefObject<unknown>;
  role?: string;
  accessibilityLabel?: string;
  accessibilityState?: { busy?: boolean; selected?: boolean };
  'aria-label'?: string;
  a11yLabel?: string;
  label?: string;
  disabled?: boolean;
  style?: unknown;
  onPress?: () => void;
  onLayout?: (e: { nativeEvent: { layout: { width: number } } }) => void;
  onChangeText?: (text: string) => void;
};

// Keep only mounted controls so stale labels cannot satisfy assertions after a refresh.
const mounted = new Set<Props>();
function Native(props: Props) {
  useLayoutEffect(() => {
    mounted.add(props);
    if (props.ref && props.onPress)
      props.ref.current = {
        measureInWindow: (cb: (...args: number[]) => void) => cb(0, 40, 320, 44),
      };
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return Children.toArray(props.children).filter(isValidElement);
}
vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  StyleSheet: { create: (s: unknown) => s },
  useWindowDimensions: () => ({ width: 320, height: 568, fontScale: 2 }),
  PanResponder: { create: () => ({}) },
  View: Native,
  Modal: Native,
  KeyboardAvoidingView: Native,
  ScrollView: Native,
  Text: Native,
  TextInput: Native,
  Image: () => null,
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Pressable: Native,
  Button: Native,
  Card: Native,
  ErrorText: Native,
}));

function find(props: Partial<Props>) {
  return [...mounted].find((p) =>
    Object.entries(props).every(([key, value]) => Reflect.get(p, key) === value),
  );
}
function control(accessibilityLabel: string) {
  const node = find({ accessibilityLabel });
  expect(node).toBeDefined();
  return node!;
}
const press = (node: Props) =>
  act(async () => {
    node.onPress!();
  });
function pending<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
const t = DICTIONARIES.en;
const salon: DirectorySalon = {
  slug: 'studio',
  name: 'Studio',
  latitude: 52.23,
  longitude: 21.01,
  distanceKm: 1,
  addressLine: 'Jasna 1',
  city: 'Warszawa',
  postalCode: '00-001',
  state: null,
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  languages: [],
  priceFromGrosze: null,
  priceServiceName: null,
  staffSpeaking: 2,
  specialties: [],
  photoUrl: null,
  rating: 4.5,
  reviewCount: 12,
  todayHours: [{ start: '10:00', end: '11:00' }],
};
let root: Root;
beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-31T12:00:00Z') });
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
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});
const api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
const props = { api, t, locale: 'en' as const, onOpen: vi.fn() };

const position = { latitude: 52.23, longitude: 21.01 };
const words = mapWords('en');
async function renderMap(salons: DirectorySalon[], visible = true) {
  await act(async () =>
    root.render(createElement(SalonMap, { ...props, salons, visible, languages: [] })),
  );
  await act(async () => {
    [...mounted].find((p) => p.onLayout)!.onLayout!({ nativeEvent: { layout: { width: 320 } } });
  });
}

it('keeps the single card open through denial and a successful location retry at 320px and 200%', async () => {
  const denied = pending<Place | null>();
  const locate = vi
    .mocked(clientLocation)
    .mockResolvedValueOnce(null)
    .mockReturnValueOnce(denied.promise)
    .mockResolvedValueOnce(position);
  vi.spyOn(api, 'freeToday').mockRejectedValue(new Error('offline'));
  await renderMap([salon]);
  expect(locate).toHaveBeenCalledExactlyOnceWith(false);
  await press([...mounted].find((p) => p.accessibilityState?.selected === false)!);
  expect(find({ role: 'region', 'aria-label': salon.name })?.style).toContainEqual({
    flexDirection: 'column',
  });
  await press(control(words.locate));
  expect(control(words.locate)).toMatchObject({
    disabled: true,
    accessibilityState: { busy: true },
  });
  await act(async () => denied.resolve(null));
  expect(find({ role: 'alert', children: t.catalog.locationFailed })).toBeDefined();
  expect(find({ role: 'img', 'aria-label': words.here })).toBeUndefined();
  expect(control(words.locate).disabled).toBe(false);
  await press(control(words.locate));
  expect(locate.mock.calls).toEqual([[false], [true], [true]]);
  expect(find({ role: 'alert' })).toBeUndefined();
  expect(find({ role: 'img', 'aria-label': words.here })).toBeDefined();
  await press(find({ a11yLabel: `${t.salon.book}: ${salon.name}` })!);
  expect(props.onOpen).toHaveBeenCalledExactlyOnceWith(salon);
});

it('discards a passive position from a hidden empty map when a new search has no permission', async () => {
  const old = pending<Place | null>();
  vi.mocked(clientLocation).mockReturnValueOnce(old.promise).mockResolvedValueOnce(null);
  await renderMap([]);
  expect(find({ role: 'status', children: t.catalog.mapEmpty })).toBeDefined();
  await renderMap([], false);
  await renderMap([salon]);
  expect(clientLocation).toHaveBeenCalledTimes(2);
  await act(async () => old.resolve(position));
  expect(find({ role: 'img', 'aria-label': words.here })).toBeUndefined();
  expect(find({ children: t.catalog.mapEmpty })).toBeUndefined();
  expect([...mounted].filter((p) => p.accessibilityState?.selected === false)).toHaveLength(1);
});

type Result = Awaited<ReturnType<ClientApi['directory']>>;
const list = (...items: DirectorySalon[]) => ({ items }) as Result;
it('keeps the new language empty after a late neighbour and retries a failed locale change', async () => {
  const old = pending<Result>();
  const directory = vi
    .spyOn(api, 'directory')
    .mockReturnValueOnce(old.promise)
    .mockResolvedValueOnce(list())
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(list(salon));
  const show = (locale: 'en' | 'pl') =>
    act(async () =>
      root.render(
        createElement(NearbySalons, { ...props, slug: 'current', locale, t: DICTIONARIES[locale] }),
      ),
    );
  await show('en');
  await show('pl');
  expect(directory.mock.calls[0]![1]?.signal?.aborted).toBe(true);
  await act(async () => old.resolve(list(salon)));
  expect(find({ role: 'heading' })).toBeUndefined();
  await show('en');
  const retry = find({ label: t.retry })!.onPress!;
  await act(async () => {
    retry();
    retry();
  });
  expect(directory).toHaveBeenCalledTimes(4);
  expect(directory).toHaveBeenLastCalledWith(
    { nearSalon: 'current', pageSize: 3 },
    expect.objectContaining({ locale: 'en', refresh: true }),
  );
  const link = find({ role: 'link' })!;
  expect(link.accessibilityLabel).toContain(salon.name);
  expect(link.accessibilityLabel).toContain(salon.city);
  await press(link);
  expect(props.onOpen).toHaveBeenCalledExactlyOnceWith(salon);
});

it('restores recent places after no match and ignores a pending city when switching back to GPS', async () => {
  const late = pending<Result>();
  const directory = vi
    .spyOn(api, 'directory')
    .mockResolvedValueOnce(list())
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce(list({ ...salon, city: 'Warka' }));
  const onSelect = vi.fn();
  const words = placeWords('en');
  const label = `${words.location}: Kraków, ${words.change}`;
  const show = (gps: string | null) =>
    act(async () =>
      root.render(
        createElement(LocationPill, {
          ...props,
          name: 'Kraków',
          manual: true,
          gps,
          onSelect,
          onOpenChange: vi.fn(),
          onRefresh: vi.fn(),
        }),
      ),
    );
  async function search(value: string) {
    await act(async () => control(words.search).onChangeText!(value));
    await act(async () => {
      vi.advanceTimersByTime(220);
    });
  }
  await show(null);
  await press(control(label));
  await search('xyz');
  expect(find({ children: t.catalog.noMatch })).toBeDefined();
  expect(find({ accessibilityLabel: 'Kraków' })).toBeUndefined();
  await search('  ');
  expect(find({ children: t.catalog.noMatch })).toBeUndefined();
  expect(control('Kraków').onPress).toBeDefined();
  await search('War');
  await show('Gdańsk');
  const choose = [...mounted].find((p) => p.accessibilityState?.selected === false)!.onPress!;
  await act(async () => {
    choose();
    choose();
  });
  expect(onSelect).toHaveBeenCalledExactlyOnceWith(null);
  expect(directory.mock.calls[1]![1]?.signal?.aborted).toBe(true);
  await press(control(label));
  await search('War');
  await act(async () => late.resolve(list(salon)));
  expect(control('Warka').onPress).toBeDefined();
  expect(find({ accessibilityLabel: salon.city })).toBeUndefined();
});
