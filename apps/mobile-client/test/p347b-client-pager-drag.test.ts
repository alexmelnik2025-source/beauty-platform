import { createElement, type ReactElement, type RefObject } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { GestureResponderEvent, LayoutChangeEvent } from 'react-native';
import { afterEach, expect, it, vi } from 'vitest';
import { PagerSurface } from '../src/PagerSurface';
import type { usePagerDrag } from '../src/usePagerDrag';

vi.mock('react-native', () => ({ Platform: { OS: 'web' }, View: 'div' }));
afterEach(() => {
  vi.unstubAllGlobals();
});

type Track = {
  ref: RefObject<HTMLDivElement | null>;
  onTransitionEnd(event: { target: unknown }): void;
};

function pager(index: number) {
  const onSelect = vi.fn();
  const pages = Array.from({ length: 4 }, () => ({ nodeType: 1, style: {}, remove: vi.fn() }));
  let next = 0;
  vi.stubGlobal('document', { createElement: () => pages[next++] });

  // Capture the real surface and its responders before the server renders the portals.
  let drag!: ReturnType<typeof usePagerDrag> & { children: ReactElement<Track> };
  renderToStaticMarkup(
    createElement(function Probe() {
      drag = PagerSurface({
        index,
        enabled: true,
        reduced: false,
        onSelect,
        children: pages.map((_, key) => createElement('div', { key })),
      }).props;
      return null;
    }),
  );
  const track = { style: { transform: '', transition: '' }, appendChild: vi.fn() };
  const props = drag.children.props;
  props.ref.current = track as unknown as HTMLDivElement;
  drag.onLayout({ nativeEvent: { layout: { width: 400 } } } as LayoutChangeEvent);

  function start(dx: number) {
    drag.onStartShouldSetResponderCapture(touch(0));
    return drag.onMoveShouldSetResponderCapture(touch(dx));
  }
  return {
    drag,
    start,
    track,
    pages,
    onSelect,
    settle: () => props.onTransitionEnd({ target: track }),
  };
}

function touch(dx: number, count = 1) {
  return {
    target: 1,
    nativeEvent: { pageX: 200 + dx, pageY: 100, touches: Array(count).fill({}) },
  } as unknown as GestureResponderEvent;
}

it.each([-1, 1])(
  'uses the 72px release threshold after a long preview (direction %i)',
  (direction) => {
    const { drag, start, track, pages, onSelect, settle } = pager(1);
    const neighbor = 1 - direction;
    expect(start(direction * 10)).toBe(true);
    drag.onResponderMove(touch(direction * 150));
    expect(track.appendChild).toHaveBeenCalledWith(pages[neighbor]);
    drag.onResponderRelease(touch(direction * 71, 0));
    expect(onSelect).not.toHaveBeenCalled();
    expect(track.style.transform).toContain('-100% + 0px');
    settle();
    expect(pages[neighbor]!.remove).toHaveBeenCalledOnce();

    expect(start(direction * 10)).toBe(true);
    drag.onResponderMove(touch(direction * 900));
    expect(track.style.transform).toContain(`-100% + ${direction * 400}px`);
    expect(onSelect).not.toHaveBeenCalled();
    drag.onResponderRelease(touch(direction * 72, 0));
    expect(onSelect.mock.calls).toEqual([[neighbor]]);
  },
);

it.each([
  [0, 100, 1],
  [3, -100, 2],
] as const)('requires a fresh gesture after dragging past page %i', (index, outward, neighbor) => {
  const { drag, start, track, onSelect } = pager(index);
  expect(start(outward)).toBe(false);
  expect(drag.onMoveShouldSetResponderCapture(touch(-outward))).toBe(false);
  expect(track.appendChild).not.toHaveBeenCalled();
  expect(onSelect).not.toHaveBeenCalled();

  expect(start(-outward)).toBe(true);
  drag.onResponderRelease(touch(-outward, 0));
  expect(onSelect.mock.calls).toEqual([[neighbor]]);
});

it('discards a long preview on multi-touch move and ignores late single-finger events', () => {
  const { drag, start, track, pages, onSelect, settle } = pager(2);
  expect(start(-20)).toBe(true);
  drag.onResponderMove(touch(-130));
  expect(track.appendChild).toHaveBeenCalledWith(pages[3]);
  drag.onResponderMove(touch(-140, 2));
  expect(track.style.transition).toContain('transform');
  drag.onResponderMove(touch(-150));
  drag.onResponderRelease(touch(-150, 0));
  expect(track.style.transform).toContain('-200% + 0px');
  settle();
  expect(pages[3]!.remove).toHaveBeenCalledOnce();
  expect(pages[2]!.remove).not.toHaveBeenCalled();
  expect(onSelect).not.toHaveBeenCalled();
});
