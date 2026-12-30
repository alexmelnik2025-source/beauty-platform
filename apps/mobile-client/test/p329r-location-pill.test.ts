import { act, createElement, useEffect, type ReactNode, type RefObject } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { ClientApi } from '../src/api';
import { pl } from '../src/locales/pl';
import { LocationPill } from '../src/screens/home/LocationPill';

const { platform, openSettings } = vi.hoisted(() => ({
  platform: { OS: 'ios' },
  openSettings: vi.fn<() => Promise<void>>(),
}));
const buttons = new Map<string, () => void>();
let change: (value: string) => void;
let message: ReactNode;

vi.mock('react-native', () => {
  const wrap = ({ children }: { children: ReactNode }) => children;
  return {
    Platform: platform,
    Linking: { openSettings },
    StyleSheet: { create: (styles: unknown) => styles },
    PanResponder: { create: () => ({}) },
    useWindowDimensions: () => ({ width: 320, height: 568, fontScale: 2 }),
    View: wrap,
    Modal: wrap,
    KeyboardAvoidingView: wrap,
    ScrollView: wrap,
    Text: ({
      accessibilityLiveRegion,
      children,
    }: {
      accessibilityLiveRegion?: string;
      children: ReactNode;
    }) => {
      useEffect(() => {
        if (accessibilityLiveRegion !== 'polite') return;
        message = children;
        return () => {
          message = undefined;
        };
      }, [accessibilityLiveRegion, children]);
      return null;
    },
    TextInput: ({ onChangeText }: { onChangeText: typeof change }) => {
      change = onChangeText;
      return null;
    },
  };
});
vi.mock('../src/screens/home/icons/LocationArrow', () => ({ LocationArrow: () => null }));
vi.mock('../src/screens/home/homePosition', () => ({
  savedPlaces: async () => ['Kraków'],
  savePlaces: vi.fn(),
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Pressable: ({
    ref,
    accessibilityLabel = 'nearby',
    onPress,
    children,
  }: {
    ref?: RefObject<unknown>;
    accessibilityLabel?: string;
    onPress: () => void;
    children: ReactNode;
  }) => {
    if (ref)
      ref.current = { measureInWindow: (cb: (...args: number[]) => void) => cb(0, 40, 120, 44) };
    useEffect(() => {
      buttons.set(accessibilityLabel, onPress);
      return () => {
        buttons.delete(accessibilityLabel);
      };
    }, [accessibilityLabel, onPress]);
    return children;
  },
}));

const pill = 'Lokalizacja: Warszawa, zmień';
const press = (label: string) => act(async () => buttons.get(label)!());
let root: ReturnType<typeof createRoot>;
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
  const props = {
    api: { directory } as unknown as ClientApi,
    t: pl,
    locale: 'pl' as const,
    name: 'Warszawa',
    manual: true,
    onOpenChange: vi.fn(),
    onSelect: vi.fn(),
    onRefresh: vi.fn(),
  };
  const render = (gps: string | null) =>
    act(async () => root.render(createElement(LocationPill, { ...props, gps })));
  await render(null);
  await press(pill);
  return { ...props, render };
}

afterEach(async () => {
  await act(async () => root.unmount());
  platform.OS = 'ios';
  openSettings.mockReset();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('keeps manual selection available when web geolocation is denied', async () => {
  platform.OS = 'web';
  const { onRefresh, onSelect } = await open();
  await press('nearby');
  expect(onRefresh).toHaveBeenCalledTimes(1);
  expect(openSettings).not.toHaveBeenCalled();
  expect(message).toBe(pl.catalog.locationFailed);
  expect(onSelect).not.toHaveBeenCalled();
  await press('Kraków');
  expect(onSelect).toHaveBeenCalledWith('Kraków');
});

it('reports a settings failure and clears it when GPS becomes available', async () => {
  openSettings.mockRejectedValueOnce(new Error('denied'));
  const { render, onSelect } = await open();
  await press('nearby');
  expect(message).toBe(pl.catalog.locationFailed);
  await render('Gdynia');
  expect(message).toBeUndefined();
  expect(onSelect).not.toHaveBeenCalled();
  await press('nearby');
  expect(onSelect).toHaveBeenCalledWith(null);
});

it.each(['reopen', 'gps', 'search'])('ignores a late settings failure after %s', async (action) => {
  let fail!: () => void;
  openSettings.mockReturnValueOnce(
    new Promise<void>((_, reject) => {
      fail = () => reject(new Error('denied'));
    }),
  );
  const { render, onSelect } = await open(vi.fn().mockResolvedValue({ items: [] }));
  await press('nearby');
  if (action === 'reopen') {
    await press('Zamknij');
    await press(pill);
  } else if (action === 'gps') {
    await render('Gdynia');
  } else {
    await search('xyz');
    expect(message).toBe(pl.catalog.noMatch);
  }
  await act(async () => fail());
  expect(message).toBe(action === 'search' ? pl.catalog.noMatch : undefined);
  expect(onSelect).not.toHaveBeenCalled();
});

async function search(term: string) {
  await act(async () => change(term));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(220);
  });
}

it('keeps the newer city list when an earlier search completes late', async () => {
  let finish!: () => void;
  const directory = vi
    .fn()
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () => resolve({ items: [{ city: 'Kraków' }] });
      }),
    )
    .mockResolvedValueOnce({ items: [{ city: 'Gdynia' }] });
  const { onSelect } = await open(directory);
  await search('kr');
  await search('gd');
  await act(async () => finish());
  expect(buttons.has('Kraków')).toBe(false);
  await press('Gdynia');
  expect(onSelect).toHaveBeenCalledWith('Gdynia');
});
