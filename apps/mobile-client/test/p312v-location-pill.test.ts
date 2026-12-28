import { act, createElement, type ReactNode, type RefObject } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { ClientApi } from '../src/api';
import { pl } from '../src/locales/pl';
import { LocationPill } from '../src/screens/home/LocationPill';
import { savePlaces } from '../src/screens/home/homePosition';

const presses = new Map<string, () => void>();
let change: (text: string) => void;
let capture: (event: unknown, gesture: { dy: number; dx: number }) => boolean;
let scroll: ((event: { nativeEvent: { contentOffset: { y: number } } }) => void) | undefined;

vi.mock('react-native', () => {
  const wrap = ({ children }: { children: ReactNode }) => children;
  return {
    Platform: { OS: 'ios' },
    StyleSheet: { create: (styles: unknown) => styles },
    useWindowDimensions: () => ({ width: 320, height: 568, fontScale: 2 }),
    PanResponder: {
      create: (handlers: { onMoveShouldSetPanResponderCapture: typeof capture }) => {
        capture = handlers.onMoveShouldSetPanResponderCapture;
        return {};
      },
    },
    Modal: wrap,
    View: wrap,
    KeyboardAvoidingView: wrap,
    Text: () => null,
    ScrollView: (props: { children: ReactNode; onScroll?: typeof scroll }) => {
      scroll = props.onScroll;
      return props.children;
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
  Pressable: (props: {
    ref?: RefObject<unknown>;
    accessibilityLabel: string;
    onPress: () => void;
    children: ReactNode;
  }) => {
    if (props.ref)
      props.ref.current = {
        measureInWindow: (cb: (...args: number[]) => void) => cb(0, 40, 120, 44),
      };
    presses.set(props.accessibilityLabel, props.onPress);
    return props.children;
  },
}));

let root: ReturnType<typeof createRoot>;
async function open(items: unknown[] = []) {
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
        api: { directory: async () => ({ items }) } as unknown as ClientApi,
        t: pl,
        locale: 'pl',
        name: 'Warszawa',
        manual: false,
        gps: null,
        onOpenChange: vi.fn(),
        onSelect,
        onRefresh: vi.fn(),
      }),
    ),
  );
  await act(async () => presses.get('Lokalizacja: Warszawa, zmień')!());
  return onSelect;
}

afterEach(async () => {
  await act(async () => root.unmount());
  presses.clear();
  vi.clearAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('keeps matching cities even when another salon is missing or its address is malformed', async () => {
  await open([null, { city: 42 }, { city: 'Gdańsk', addressLine: 42 }, { city: 'Gdynia' }]);
  await act(async () => change('gd'));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(220);
  });
  expect(presses.has('Gdańsk')).toBe(true);
  expect(presses.has('Gdynia')).toBe(true);
});

it('commits only the first tap before the picker closes', async () => {
  const select = await open();
  const tap = presses.get('Kraków')!;
  await act(async () => {
    tap();
    tap();
  });
  expect(select).toHaveBeenCalledTimes(1);
  expect(savePlaces).toHaveBeenCalledTimes(1);
  await act(async () => presses.get('Lokalizacja: Warszawa, zmień')!());
  await act(async () => presses.get('Kraków')!());
  expect(select).toHaveBeenCalledTimes(2);
});

it('allows scrolling back up the results and still dismisses from the top', async () => {
  await open(Array.from({ length: 30 }, (_, i) => ({ city: 'City ' + i })));
  await act(async () => change('City'));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(220);
  });
  const drag = () => capture({}, { dy: 50, dx: 0 });
  scroll?.({ nativeEvent: { contentOffset: { y: 180 } } });
  expect(drag()).toBe(false);
  scroll?.({ nativeEvent: { contentOffset: { y: 0 } } });
  expect(drag()).toBe(true);
});
