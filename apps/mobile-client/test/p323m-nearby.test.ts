import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ViewProps } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientApi, type DirectorySalon } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { Text } from 'react-native';
import { NearbySalons } from '../src/screens/NearbySalons';
import { Pressable, Button, Card, ErrorText } from '../src/ui';

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  StyleSheet: { create: (s: unknown) => s },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  View: vi.fn(({ children }: ViewProps) => children),
  Image: () => null,
  Text: vi.fn(() => null),
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Card: vi.fn(({ children }: { children: ReactNode }) => children),
  Pressable: vi.fn(({ children }: { children: ReactNode }) => children),
  Button: vi.fn(() => null),
  ErrorText: vi.fn(() => null),
}));

const t = DICTIONARIES.en;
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
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});
const api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
const props = { api, t, locale: 'en' as const, onOpen: vi.fn() };
type Result = Awaited<ReturnType<ClientApi['directory']>>;
const list = (...items: Partial<DirectorySalon>[]) => ({ items }) as Result;
const studio = { name: 'Studio', slug: 'studio', distanceKm: 2 };
const show = async () =>
  act(async () => root.render(createElement(NearbySalons, { ...props, slug: 'current' })));

it('hides the section for an empty directory', async () => {
  vi.spyOn(api, 'directory').mockResolvedValue(list());
  await show();
  expect(Card).not.toHaveBeenCalled();
});

it('keeps only usable links to other salons before applying the limit', async () => {
  vi.spyOn(api, 'directory').mockResolvedValue(
    list(
      { distanceKm: 0, slug: 'current', name: 'Current' },
      { distanceKm: 1, name: 'Missing slug' },
      { distanceKm: 1, slug: 'blank', name: '  ' },
      studio,
      { ...studio, distanceKm: 3 },
    ),
  );
  await show();
  expect(Pressable).toHaveBeenCalledTimes(1);
  const link = vi.mocked(Pressable).mock.calls[0]![0];
  expect(link.accessibilityLabel).toContain(studio.name);
  link.onPress?.({} as never);
  expect(props.onOpen).toHaveBeenCalledWith(studio);
});

it('keeps long text scalable and unrestricted at 320 px and double font scale', async () => {
  const name = 'Studio '.repeat(15).trim();
  const city = 'Warszawa';
  vi.spyOn(api, 'directory').mockResolvedValue(list({ ...studio, name, city }));
  await show();
  const label = vi.mocked(Pressable).mock.lastCall![0].accessibilityLabel;
  expect(label).toContain(name);
  expect(label).toContain(city);
  const texts = vi.mocked(Text).mock.calls.map(([p]) => p);
  expect(texts.map((p) => p.children)).toContain(name);
  for (const text of texts) {
    expect(text.numberOfLines).toBeUndefined();
    expect(text.allowFontScaling).not.toBe(false);
  }
});

it('retries once after timeout and ignores the expired response', async () => {
  const old = Promise.withResolvers<Result>();
  const directory = vi
    .spyOn(api, 'directory')
    .mockReturnValueOnce(old.promise)
    .mockResolvedValue(list(studio));
  await show();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(30000);
  });
  expect(vi.mocked(ErrorText).mock.lastCall![0].children).toBe(t.error.network);
  const retry = vi.mocked(Button).mock.lastCall![0];
  expect(retry.label).toBe(t.retry);
  await act(async () => {
    retry.onPress();
    retry.onPress();
  });
  expect(directory).toHaveBeenCalledTimes(2);
  expect(directory.mock.lastCall![1]?.refresh).toBe(true);
  await act(async () => old.resolve(list({ ...studio, name: 'Old' })));
  expect(vi.mocked(Pressable).mock.lastCall![0].accessibilityLabel).toContain(studio.name);
});
