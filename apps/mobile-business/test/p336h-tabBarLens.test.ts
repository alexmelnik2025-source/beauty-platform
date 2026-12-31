import { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TabBarLens } from '../src/TabBarLens';
import { settle } from '../src/tabBarMotion';
import { DICTIONARIES } from '../src/i18n';

type Pointer = {
  nativeEvent: {
    clientX: number;
    clientY: number;
    pointerId: number;
    isPrimary: boolean;
    button: number;
  };
};
type Layout = { onLayout(event: { nativeEvent: { layout: { width: number } } }): void };
type Track = Layout &
  Record<
    'onPointerDown' | 'onPointerMove' | 'onPointerUp' | 'onPointerCancel',
    (event: Pointer) => void
  >;
type Tab = Layout & {
  accessibilityLabel: string;
  'aria-selected': boolean;
  accessibilityState: { selected: boolean };
};
let track: Track;
let buttons: Tab[];
const onSelect = vi.fn();
let change: (value: boolean) => void;
let resolveSetting: (value: boolean) => void;
const remove = vi.fn();
const readSetting = vi.fn<() => Promise<boolean>>();
vi.mock('../src/tabBarMotion', { spy: true });
vi.mock('react-native', async () => {
  const rn = await vi.importActual<typeof import('react-native')>('react-native-web');
  return {
    ...rn,
    AccessibilityInfo: {
      isReduceMotionEnabled: () => readSetting(),
      addEventListener(event: string, callback: typeof change) {
        expect(event).toBe('reduceMotionChanged');
        change = callback;
        return { remove };
      },
    },
    Animated: { ...rn.Animated, View: ({ children }: { children: ReactNode }) => children },
    View(props: Track & { accessibilityRole?: string; children: ReactNode }) {
      if (props.accessibilityRole === 'tablist') {
        track = props;
        buttons = [];
      }
      return props.children;
    },
    Pressable(props: Tab) {
      buttons.push(props);
      return null;
    },
  };
});
const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
const t = DICTIONARIES.pl;
const tabs = [
  { id: 'calendar', label: t.navigation.calendar },
  { id: 'shop', label: t.shop.open },
  { id: 'more', label: t.navigation.more },
];
function render(selected: string, items = tabs) {
  act(() => root.render(createElement(TabBarLens<string>, { tabs: items, selected, onSelect })));
}
function layout(node: Layout, width: number) {
  node.onLayout({ nativeEvent: { layout: { width } } });
}
function pointer(clientX: number, pointerId = 1, clientY = 10) {
  return { nativeEvent: { clientX, clientY, pointerId, isPrimary: pointerId === 1, button: 0 } };
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
  root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument: Object.assign(new EventTarget(), {
        defaultView: { HTMLIFrameElement: class {} },
      }),
    }),
  );
  readSetting.mockImplementation(
    () =>
      new Promise<boolean>((resolve) => {
        resolveSetting = resolve;
      }),
  );
});
function mount() {
  render('calendar');

  // Simulate unequal measured labels at 200% in a 320px viewport, without the clients tab.
  act(() => {
    layout(track, 320 - 2 * (12 + 8 + 1));
    buttons.forEach((button, i) => layout(button, [110, 98, 70][i]!));
  });
}
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

it('ignores a release after all tabs disappear and accepts a fresh drag after recovery', () => {
  mount();
  track.onPointerDown(pointer(40));
  track.onPointerMove(pointer(160));
  render('calendar', []);
  track.onPointerUp(pointer(160));
  expect(onSelect).not.toHaveBeenCalled();
  render('calendar');
  track.onPointerDown(pointer(40));
  track.onPointerMove(pointer(260));
  track.onPointerUp(pointer(260));
  track.onPointerUp(pointer(260));
  expect(onSelect.mock.calls).toEqual([['more']]);
});
it('honours live motion changes over a stale read across unequal large labels', async () => {
  mount();
  act(() => change(true));
  await act(async () => {
    resolveSetting(false);
  });
  render('shop');
  expect(settle).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), 110, false);
  expect(
    buttons.map((b) => [b.accessibilityLabel, b.accessibilityState.selected, b['aria-selected']]),
  ).toEqual(tabs.map((t) => [t.label, t.id === 'shop', t.id === 'shop']));
  act(() => change(false));
  render('more');
  expect(settle).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), 208, true);
  act(() => change(true));
  expect(settle).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), 208, false);
});
it('defaults to reduced motion on read failure and unsubscribes on exit', async () => {
  readSetting.mockRejectedValueOnce(new Error('unavailable'));
  mount();
  await act(async () => {
    await Promise.resolve();
  });
  render('more');
  expect(settle).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), 208, false);
  act(() => root.render(null));
  expect(remove).toHaveBeenCalledOnce();
  mount();
  act(() => root.render(null));
  await act(async () => {
    resolveSetting(false);
  });
  expect(remove).toHaveBeenCalledTimes(2);
});
