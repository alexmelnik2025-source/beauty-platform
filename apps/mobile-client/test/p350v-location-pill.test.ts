import { act, createElement, useLayoutEffect, type ReactNode, type RefObject } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { ClientApi } from '../src/api';
import { pl } from '../src/locales/pl';
import { LocationPill } from '../src/screens/home/LocationPill';
import { placeWords } from '../src/screens/home/placeWords';

const words = placeWords('pl');
const address = 'Warszawa, Aleja Komisji Edukacji Narodowej 123, lokal 456, wejście od dziedzińca';
const label = `${words.location}: ${address}, ${words.change}`;
const { openSettings } = vi.hoisted(() => ({ openSettings: vi.fn<() => Promise<void>>() }));
type Button = {
  ref?: RefObject<unknown>;
  accessibilityLabel?: string;
  accessibilityState?: { expanded?: boolean; selected?: boolean };
  onPress: () => void;
  style: unknown;
  children: ReactNode;
};
const buttons = new Map<string, Button>();
const texts = new Map<
  string,
  { style: unknown; numberOfLines?: number; accessibilityLiveRegion?: string }
>();
let input: { accessibilityLabel: string; onChangeText: (value: string) => void; style: unknown };

vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));
vi.mock('../src/screens/home/icons/LocationArrow', () => ({ LocationArrow: () => null }));
vi.mock('../src/screens/home/homePosition', () => ({
  savedPlaces: async () => [],
  savePlaces: vi.fn(),
}));
vi.mock('react-native', () => {
  const wrap = ({ children }: { children: ReactNode }) => children;
  return {
    Platform: { OS: 'android' },
    Linking: { openSettings },
    StyleSheet: { create: (styles: unknown) => styles },
    PanResponder: { create: () => ({}) },
    useWindowDimensions: () => ({ width: 320, height: 568, fontScale: 2 }),
    View: wrap,
    Modal: wrap,
    KeyboardAvoidingView: wrap,
    ScrollView: wrap,
    Text: ({ children, ...props }: { children: ReactNode; style: unknown }) => {
      useLayoutEffect(() => {
        if (typeof children !== 'string') return;
        texts.set(children, props);
        return () => {
          texts.delete(children);
        };
      });
      return null;
    },
    TextInput: (props: typeof input) => {
      input = props;
      return null;
    },
  };
});
vi.mock('../src/ui', () => ({
  colors: {},
  Pressable: (props: Button) => {
    useLayoutEffect(() => {
      if (props.ref)
        props.ref.current = {
          measureInWindow: (cb: (...args: number[]) => void) => cb(0, 40, 320, 44),
        };
      const key = props.accessibilityLabel ?? words.near;
      buttons.set(key, props);
      return () => {
        buttons.delete(key);
      };
    });
    return props.children;
  },
}));

let root: ReturnType<typeof createRoot>;
const press = (key: string) => act(async () => buttons.get(key)!.onPress());
async function open(directory = vi.fn()) {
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
  const onSelect = vi.fn();
  await act(async () =>
    root.render(
      createElement(LocationPill, {
        api: { directory } as unknown as ClientApi,
        t: pl,
        locale: 'pl',
        name: address,
        manual: true,
        gps: null,
        onOpenChange: vi.fn(),
        onSelect,
        onRefresh: vi.fn(),
      }),
    ),
  );
  await press(label);
  return onSelect;
}

async function search(term: string) {
  await act(async () => input.onChangeText(term));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(220);
  });
}

afterEach(async () => {
  await act(async () => root.unmount());
  vi.resetAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('keeps the full address readable and the manual search labelled at 320px and 200% text', async () => {
  await open();
  const pill = buttons.get(label)!;
  expect(pill.accessibilityState?.expanded).toBe(true);
  expect(pill.style).toContainEqual({ maxWidth: '100%' });
  expect(texts.get(address)?.style).toContainEqual(expect.objectContaining({ flexShrink: 1 }));
  expect(texts.get(address)?.numberOfLines).toBeUndefined();
  expect(buttons.get(words.near)?.style).toContainEqual({ flexDirection: 'column' });
  expect(texts.has(words.search)).toBe(true);
  expect(input.accessibilityLabel).toBe(words.search);
  expect(input.style).toContainEqual({ width: '100%' });
});

it('ignores a late settings rejection after a successful retry without permission', async () => {
  let reject!: () => void;
  openSettings
    .mockReturnValueOnce(
      new Promise<void>((_, fail) => {
        reject = fail;
      }),
    )
    .mockResolvedValueOnce(undefined);
  const select = await open();
  await press(words.near);
  // A second tap within 350 ms is the same tap.
  await act(async () => {
    await vi.advanceTimersByTimeAsync(350);
  });
  await press(words.near);
  expect(openSettings).toHaveBeenCalledTimes(2);
  await act(async () => reject());
  expect(texts.has(pl.catalog.locationFailed)).toBe(false);
  expect(buttons.get(words.near)?.accessibilityState?.selected).toBe(false);
  expect(select).not.toHaveBeenCalled();
});

it('retries manual search after a network error and selects the full result once on double tap', async () => {
  const city = 'Nowy Dwór Mazowiecki';
  const district = 'Osiedle Młodych';
  const place = `${city}, ${district}`;
  const directory = vi
    .fn()
    .mockRejectedValueOnce(new TypeError('Network request failed'))
    .mockResolvedValueOnce({ items: [{ city, addressLine: `ul. Długa 12, ${district}` }] });
  const select = await open(directory);
  await search('osiedle');
  expect(texts.get(pl.error.network)?.accessibilityLiveRegion).toBe('polite');
  await search('');
  await search('osiedle');
  expect(texts.has(pl.error.network)).toBe(false);
  const tap = buttons.get(place)!.onPress;
  await act(async () => {
    tap();
    tap();
  });
  expect(select).toHaveBeenCalledExactlyOnceWith(place);
  expect(buttons.get(label)?.accessibilityState?.expanded).toBe(false);
});

it('aborts a search on close and discards its empty response after reopening', async () => {
  let finish!: () => void;
  const directory = vi.fn<(...args: Parameters<ClientApi['directory']>) => Promise<unknown>>(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ items: [] });
      }),
  );
  await open(directory);
  await search('gd');
  const [, options] = directory.mock.calls[0]!;
  await press(words.close);
  expect(options?.signal?.aborted).toBe(true);
  await press(label);
  await act(async () => finish());
  expect(texts.has(pl.catalog.noMatch)).toBe(false);
});
