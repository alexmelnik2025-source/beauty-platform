import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ActivityIndicator, Pressable, ScrollView, Text } from 'react-native';
import { ApiError, ClientApi, type PublicLocation } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { OpenBooking } from '../src/screens/OpenBooking';

jest.mock('react-native', () => {
  const container = ({ children }: { children: ReactNode }) => children;
  return {
    Platform: { OS: 'android', select: (options: { default: unknown }) => options.default },
    StyleSheet: { create: (styles: unknown) => styles },
    ScrollView: jest.fn(container),
    View: container,
    Pressable: jest.fn(container),
    Text: jest.fn(() => null),
    ActivityIndicator: jest.fn(() => null),
  };
});

const t = DICTIONARIES.pl;
const api = new ClientApi('', { get: async () => null, set: async () => {} });
const salon = {
  slug: 'studio',
  services: [],
  staff: [],
  categories: [],
} as unknown as PublicLocation;
const onBack = jest.fn<() => void>();
const onLoaded = jest.fn<(value: PublicLocation) => void>();
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: {} });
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
  jest.useRealTimers();
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const open = (slug: string, name = '') =>
  act(async () => {
    root.render(createElement(OpenBooking, { key: slug, api, t, slug, name, onBack, onLoaded }));
  });
const message = (role: 'heading' | 'alert') =>
  jest.mocked(Text).mock.calls.findLast(([p]) => p.role === role)?.[0];
const button = (label: string) =>
  jest.mocked(Pressable).mock.calls.findLast(([p]) => p.accessibilityLabel === label)![0];

const press = (label: string) =>
  act(async () => {
    const onPress = button(label).onPress as () => void;
    onPress();
  });

it('uses the booking title and refuses a default salon returned for an incomplete link', async () => {
  jest.spyOn(api, 'salon').mockResolvedValue(salon);
  await open('');
  expect(message('heading')?.children).toBe(t.book.title);
  expect(message('alert')?.children).toBe(t.error.network);
  expect(onLoaded).not.toHaveBeenCalled();
  await press(t.book.back);
  expect(onBack).toHaveBeenCalledTimes(1);
});

it('keeps the unknown salon error when a previous link finally succeeds', async () => {
  const pending = Promise.withResolvers<PublicLocation>();
  const read = jest
    .spyOn(api, 'salon')
    .mockReturnValueOnce(pending.promise)
    .mockRejectedValueOnce(new ApiError(404, 'Unknown salon'));
  await open('studio');
  await open('missing', 'Missing');
  expect(message('alert')?.children).toBe(t.error.notFound);
  await act(async () => pending.resolve(salon));
  expect(onLoaded).not.toHaveBeenCalled();
  expect(message('heading')?.children).toBe('Missing');
  expect(read.mock.calls).toEqual([['studio'], ['missing']]);
});

it('retries a timed out link and ignores the expired response during the new request', async () => {
  jest.useFakeTimers();
  const expired = Promise.withResolvers<PublicLocation>();
  const fresh = Promise.withResolvers<PublicLocation>();
  const read = jest
    .spyOn(api, 'salon')
    .mockReturnValueOnce(expired.promise)
    .mockReturnValueOnce(fresh.promise);
  await open('studio');
  await act(async () => {
    await jest.advanceTimersByTimeAsync(30_000);
  });
  expect(message('alert')?.children).toBe(t.error.network);
  jest.mocked(ActivityIndicator).mockClear();
  await press(t.retry);
  expect(jest.mocked(ActivityIndicator).mock.lastCall?.[0]).toMatchObject({
    accessibilityLabel: t.loading,
    accessibilityState: { busy: true },
  });
  expect(read.mock.calls).toEqual([['studio'], ['studio']]);
  await act(async () => expired.resolve({ ...salon, name: 'Old' }));
  expect(onLoaded).not.toHaveBeenCalled();
  await act(async () => fresh.resolve(salon));
  expect(onLoaded).toHaveBeenCalledTimes(1);
  expect(onLoaded).toHaveBeenCalledWith(salon);
});

it('allows long text to wrap and both actions to fit a 320 px scroll view', async () => {
  jest.spyOn(api, 'salon').mockRejectedValue(new ApiError(404, 'Unknown salon'));
  const name = 'Studio fryzur i pielęgnacji włosów w Warszawie';
  await open('missing', name);
  const scroll = jest.mocked(ScrollView).mock.lastCall![0];
  expect(scroll.horizontal).not.toBe(true);
  expect(scroll.scrollEnabled).not.toBe(false);
  const { padding } = scroll.contentContainerStyle as { padding: number };
  const available = 320 - 2 * padding;
  expect(available).toBeGreaterThanOrEqual(280);
  expect(message('heading')?.children).toBe(name);
  expect(message('alert')?.children).toBe(t.error.notFound);
  for (const [props] of jest.mocked(Text).mock.calls) {
    expect(props.numberOfLines).toBeUndefined();
  }
  for (const label of [t.book.back, t.retry]) {
    const { style } = button(label);
    const layers = typeof style === 'function' ? style({ pressed: false }) : style;
    const layout = Object.assign({}, ...([layers] as unknown[]).flat(Infinity));
    expect(layout.maxWidth).toBe('100%');
    expect(layout.minWidth ?? 0).toBeLessThanOrEqual(available);
  }
});
