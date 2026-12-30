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
vi.mock('../src/useReducedMotion', () => ({ useReducedMotion: () => true }));
vi.mock('../src/tabBarMotion', { spy: true });
vi.mock('react-native', async () => {
  const rn = await vi.importActual<typeof import('react-native')>('react-native-web');
  return {
    ...rn,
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
function render(selected: string) {
  act(() => root.render(createElement(TabBarLens<string>, { tabs, selected, onSelect })));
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
  render('calendar');
  // Simulate unequal measured labels at 200% in a 320px viewport, without the clients tab.
  act(() => {
    layout(track, 320 - 2 * (12 + 8 + 1));
    buttons.forEach((button, i) => layout(button, [110, 98, 70][i]!));
  });
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

it('snaps to the measured offset without a spring and exposes the selected tab', () => {
  render('more');
  expect(buttons.map((b) => b.accessibilityLabel)).toEqual(tabs.map((tab) => tab.label));
  expect(buttons.map((b) => b['aria-selected'] && b.accessibilityState.selected)).toEqual([
    false,
    false,
    true,
  ]);
  expect(settle).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), 208, false);
  vi.mocked(settle).mockClear();
  track.onPointerDown(pointer(240));
  track.onPointerMove(pointer(90));
  track.onPointerCancel(pointer(90));
  expect(onSelect).not.toHaveBeenCalled();
  expect(settle).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), 208, false);
});
it('only the dragging finger can complete the selection, once', () => {
  track.onPointerDown(pointer(50));
  track.onPointerMove(pointer(155));
  track.onPointerDown(pointer(250, 2));
  track.onPointerUp(pointer(250, 2));
  track.onPointerUp(pointer(155));
  track.onPointerUp(pointer(155));
  expect(onSelect.mock.calls).toEqual([['shop']]);
});
it('does not switch tabs during a vertical swipe with horizontal drift', () => {
  track.onPointerDown(pointer(100));
  track.onPointerMove(pointer(120, 1, 80));
  track.onPointerUp(pointer(150, 1, 110));
  expect(onSelect).not.toHaveBeenCalled();
});
