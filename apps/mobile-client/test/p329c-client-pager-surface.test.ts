import { act, createElement, useImperativeHandle, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { GestureResponderEvent, LayoutChangeEvent } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PagerSurface } from '../src/PagerSurface';
import type { usePagerDrag } from '../src/usePagerDrag';

type TrackProps = {
  ref: React.Ref<HTMLDivElement>;
  onTransitionEnd(event: { target: unknown }): void;
};
type Surface = ReturnType<typeof usePagerDrag> & { children: ReactElement<TrackProps> };
let surface: Surface;
let track: HTMLDivElement;
let root: Root;
const pages: HTMLDivElement[] = [];
const onSelect = vi.fn();
const style = { overscrollBehaviorX: 'contain' };

// Mount the real pager and gesture hook. Only the host view and DOM are simulated.
vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  View(props: Surface) {
    surface = props;
    useImperativeHandle(props.children.props.ref, () => track, []);
    return null;
  },
}));

beforeEach(() => {
  onSelect.mockClear();
  pages.length = 0;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
    documentElement: { style },
    createElement() {
      const page = {
        nodeType: 1,
        style: {},
        parentElement: null,
        remove() {
          Object.assign(page, { parentElement: null });
        },
      } as unknown as HTMLDivElement;
      pages.push(page);
      return page;
    },
  });
  vi.stubGlobal('document', ownerDocument);
  track = {
    style: {},
    appendChild(page: HTMLDivElement) {
      Object.assign(page, { parentElement: track });
    },
  } as unknown as HTMLDivElement;
  root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as HTMLDivElement,
  );
});

afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

function render(index: number, reduced = false, enabled = true) {
  act(() =>
    root.render(
      createElement(PagerSurface, {
        index,
        reduced,
        enabled,
        onSelect,
        children: [0, 1, 2, 3].map((key) => createElement('div', { key })),
      }),
    ),
  );
}

function touch(pageX: number) {
  return {
    target: 1,
    nativeEvent: { pageX, pageY: 100, touches: [{}] },
  } as unknown as GestureResponderEvent;
}

function swipe(dx: number) {
  surface.onLayout({ nativeEvent: { layout: { width: 320 } } } as LayoutChangeEvent);
  surface.onStartShouldSetResponderCapture(touch(160));
  const end = touch(160 + dx);
  expect(surface.onMoveShouldSetResponderCapture(end)).toBe(true);
  surface.onResponderMove(end);
  return end;
}

function finish(target: unknown = track) {
  surface.children.props.onTransitionEnd({ target });
}

it('keeps visited pages mounted with their scroll position and only the active page interactive', () => {
  render(1);
  const first = pages[1]!;
  expect(pages.filter((p) => p.parentElement === track)).toEqual([first]);
  expect(first.style.left).toBe('100%');
  expect(first.inert).toBe(false);
  first.scrollTop = 137;
  render(3);
  expect(first.parentElement).toBe(track);
  expect(first.style.display).toBe('none');
  expect(first.inert).toBe(true);
  expect(pages[3]!.inert).toBe(false);
  render(1);
  expect(pages[1]).toBe(first);
  expect(first.scrollTop).toBe(137);
  expect(first.style.display).toBe('flex');
  expect(first.inert).toBe(false);
});

it.each([
  [-90, 2],
  [90, 0],
])(
  'previews an inert neighbor during a %i px swipe and hides the old page after settling',
  (dx, next) => {
    render(1);
    const end = swipe(dx);
    const preview = pages[next]!;
    expect(preview.parentElement).toBe(track);
    expect(preview.inert).toBe(true);
    expect(track.style.transform).toContain(`${dx}px`);
    expect(onSelect).not.toHaveBeenCalled();
    surface.onResponderRelease(end);
    expect(onSelect.mock.calls).toEqual([[next]]);
    render(next);
    expect(preview.inert).toBe(false);
    expect(pages[1]!.inert).toBe(true);
    expect(pages[1]!.style.display).toBe('flex');
    finish(preview);
    expect(pages[1]!.style.display).toBe('flex');
    finish();
    expect(pages[1]!.style.display).toBe('none');
  },
);

it('ignores a stale transition during another drag and detaches unvisited previews after cancellation', () => {
  render(1);
  surface.onResponderRelease(swipe(-30));
  expect(track.style.transition).toContain('transform');
  swipe(50);
  finish();
  expect(pages[0]!.parentElement).toBe(track);
  surface.onResponderTerminate();
  finish();
  expect(pages[0]!.parentElement).toBeNull();
  expect(pages[2]!.parentElement).toBeNull();
  expect(onSelect).not.toHaveBeenCalled();
});

it('cancels a pending swipe when disabled and ignores the late release', () => {
  render(1);
  const end = swipe(-90);
  render(1, false, false);
  surface.onResponderRelease(end);
  finish();
  expect(pages[2]!.parentElement).toBeNull();
  expect(onSelect).not.toHaveBeenCalled();
});

it('switches on release without preview or animation with reduced motion', () => {
  render(1, true);
  const initial = track.style.transform;
  const end = swipe(-90);
  expect(track.style.transform).toBe(initial);
  expect(pages[2]!.parentElement).toBeNull();
  surface.onResponderRelease(end);
  expect(onSelect.mock.calls).toEqual([[2]]);
  render(2, true);
  expect(track.style.transition).toBe('none');
  expect(pages[1]!.style.display).toBe('none');
  expect(pages[2]!.parentElement).toBe(track);
});

it('restores the previous horizontal overscroll setting on unmount', () => {
  render(0);
  expect(style.overscrollBehaviorX).toBe('none');
  act(() => root.render(null));
  expect(style.overscrollBehaviorX).toBe('contain');
});
