import { act, createElement, type ReactNode } from 'react';
import type { GestureResponderEvent, LayoutChangeEvent } from 'react-native';
import { afterEach, expect, it, vi } from 'vitest';
import { BusinessTabPager, type MainTab } from '../src/BusinessTabPager';
import { usePagerDrag, type PagerProps } from '../src/usePagerDrag';

vi.mock('react-native', () => ({ Platform: { OS: 'web' }, View: 'View' }));
vi.mock('../src/useReducedMotion', () => ({ useReducedMotion: () => reduced }));
vi.mock('../src/PagerSurface', () => ({
  PagerSurface(props: PagerProps) {
    drag = usePagerDrag(props, translate);
    panels = props.children.map(
      (page) => page.props as { 'aria-hidden': boolean; 'aria-label': string },
    );
    return null;
  },
}));
let reduced: boolean;
let drag: ReturnType<typeof usePagerDrag>;
let panels: { 'aria-hidden': boolean; 'aria-label': string }[];
const translate = vi.fn();
const select = vi.fn();
const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;

function mount(motionReduced: boolean) {
  reduced = motionReduced;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  root = createRoot(
    Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument }),
  );
  return (selected: MainTab, ids: MainTab[] = ['calendar', 'more']) => {
    act(() =>
      root.render(
        createElement(BusinessTabPager, {
          tabs: ids.map((id) => ({ id, label: id })),
          selected,
          enabled: true,
          onSelect: select,
          children: { calendar: null, clients: null, shop: null, more: null },
        }),
      ),
    );
    drag.onLayout({ nativeEvent: { layout: { width: 320 } } } as LayoutChangeEvent);
  };
}
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function touch(pageX: number, count = 1) {
  const target = { contains: () => true };
  return {
    target,
    currentTarget: target,
    nativeEvent: { pageX, pageY: 40, touches: Array(count) },
  } as unknown as GestureResponderEvent;
}
function move(dx: number) {
  drag.onStartShouldSetResponderCapture(touch(160));
  const event = touch(160 + dx);
  const captured = drag.onMoveShouldSetResponderCapture(event);
  if (captured) drag.onResponderMove(event);
  return captured;
}

it.each([false, true])('discards a late release after access changes (reduced = %s)', (motion) => {
  const render = mount(motion);
  render('calendar');
  expect(move(-100)).toBe(true);
  const old = drag;
  render('calendar', ['calendar']);
  old.onResponderRelease(touch(60, 0));
  expect(select).not.toHaveBeenCalled();
  expect(move(-100)).toBe(false);
  expect(move(100)).toBe(false);
  expect(panels).toEqual([
    expect.objectContaining({ 'aria-label': 'calendar', 'aria-hidden': false }),
  ]);
});

it('returns a short preview when capture sees the second finger before responder start', () => {
  mount(false)('more');
  expect(move(40)).toBe(true);
  drag.onStartShouldSetResponderCapture(touch(200, 2));
  drag.onResponderStart(touch(200, 2));
  drag.onResponderRelease(touch(260, 0));
  expect(translate.mock.calls).toEqual([
    [40, false, false],
    [0, true],
  ]);
  expect(select).not.toHaveBeenCalled();
});

it.each([
  ['calendar', -1, 'more'],
  ['more', 1, 'calendar'],
] as const)(
  'keeps %s still until a complete inward swipe with reduced motion',
  (id, sign, next) => {
    mount(true)(id);
    expect(move(-sign * 90)).toBe(false);
    expect(move(sign * 70)).toBe(true);
    drag.onResponderRelease(touch(160 + sign * 70, 0));
    expect(select).not.toHaveBeenCalled();
    expect(move(sign * 71)).toBe(true);
    expect(translate.mock.calls.every(([dx, animate]) => dx === 0 && !animate)).toBe(true);
    const release = touch(160 + sign * 71, 0);
    drag.onResponderRelease(release);
    drag.onResponderRelease(release);
    expect(select.mock.calls).toEqual([[next]]);
  },
);
