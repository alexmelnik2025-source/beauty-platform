import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { PagerSurface } from '../src/PagerSurface';
import type { usePagerDrag } from '../src/usePagerDrag';

type Drag = ReturnType<typeof usePagerDrag>;
let drag: Drag;
function MockView(props: Drag & { children: ReactNode }) {
  drag = props;
  return props.children;
}
jest.mock('react-native', () => ({ Platform: { OS: 'web' }, View: MockView }));

// Minimal DOM for React's track and portals in the Node Jest environment.
class Div {
  nodeType = 1;
  tagName = 'DIV';
  ownerDocument = document;
  style: Record<string, string> = {};
  children: Div[] = [];
  parentElement: Div | null = null;
  inert = false;
  textContent = '';
  addEventListener() {}
  appendChild(child: Div) {
    child.remove();
    this.children.push(child);
    child.parentElement = this;
  }
  removeChild(child: Div) {
    this.children.splice(this.children.indexOf(child), 1);
    child.parentElement = null;
  }
  remove() {
    this.parentElement?.removeChild(this);
  }
}

const { createRoot } = jest.requireActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
let container: Div;
const track = () => container.children[0]!;
const onSelect = jest.fn<(index: number) => void>();

beforeEach(() => {
  onSelect.mockClear();
  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true,
    window: { HTMLIFrameElement: class {} },
    document: {
      documentElement: { style: {} },
      createElement: () => new Div(),
      addEventListener() {},
    },
  });
  container = new Div();
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  for (const key of ['document', 'window', 'IS_REACT_ACT_ENVIRONMENT'])
    Reflect.deleteProperty(globalThis, key);
});

function render(index: number, enabled = true, reduced = false) {
  act(() =>
    root.render(
      createElement(PagerSurface, {
        index,
        enabled,
        reduced,
        onSelect,
        children: ['Calendar', 'Clients', 'Shop'].map((name) =>
          createElement('div', { key: name }, name),
        ),
      }),
    ),
  );
}
function layout(width: number) {
  drag.onLayout?.({ nativeEvent: { layout: { width } } } as Parameters<Drag['onLayout']>[0]);
}
function touch(pageX: number, count = 1) {
  const target = { contains: () => true };
  return {
    target,
    currentTarget: target,
    nativeEvent: { pageX, pageY: 40, touches: Array.from({ length: count }, () => ({})) },
  } as unknown as Parameters<Drag['onResponderMove']>[0];
}
function move(dx: number) {
  drag.onStartShouldSetResponderCapture(touch(160));
  const event = touch(160 + dx);
  const captured = drag.onMoveShouldSetResponderCapture(event);
  if (captured) drag.onResponderMove(event);
  return captured;
}
const visible = () =>
  track()
    .children.filter((page) => page.style.display === 'flex')
    .map((page) => page.children[0]!.textContent);

it('cleans up a cancelled preview if a resize interrupts the return before the next capture', () => {
  render(1);
  layout(320);
  expect(move(-50)).toBe(true);
  drag.onResponderRelease(touch(110, 0));
  expect(visible()).toEqual(['Clients', 'Shop']);
  drag.onStartShouldSetResponderCapture(touch(160));
  layout(640);
  expect(track().style.transition).toBe('none');
  expect(visible()).toEqual(['Clients']);
  expect(drag.onMoveShouldSetResponderCapture(touch(260))).toBe(false);
  expect(onSelect).not.toHaveBeenCalled();
});

it('hides the previous page after a full-width drag with no remaining transition', () => {
  render(0);
  layout(320);
  const calendar = track().children[0]!;
  expect(move(-340)).toBe(true);
  expect(track().style.transform).toBe('translate3d(calc(0% + -320px), 0, 0)');
  drag.onResponderRelease(touch(-180, 0));
  expect(onSelect.mock.calls).toEqual([[1]]);
  render(1);
  expect(visible()).toEqual(['Clients']);
  expect(calendar.inert).toBe(true);
  render(0);
  expect(track().children[0]).toBe(calendar);
});

it.each([false, true])(
  'ignores a two-finger move and accepts the next swipe once (reduced = %s)',
  (reduced) => {
    render(1, true, reduced);
    layout(320);
    expect(move(100)).toBe(true);
    expect(visible()).toEqual(reduced ? ['Clients'] : ['Clients', 'Calendar']);
    drag.onResponderMove(touch(240, 2));
    drag.onResponderRelease(touch(260, 0));
    expect(onSelect).not.toHaveBeenCalled();
    expect(track().style.transform).toBe('translate3d(calc(-100% + 0px), 0, 0)');
    expect(move(-100)).toBe(true);
    drag.onResponderRelease(touch(60, 0));
    drag.onResponderRelease(touch(60, 0));
    expect(onSelect.mock.calls).toEqual([[2]]);
    render(2, true, reduced);
    expect(
      track()
        .children.filter((page) => !page.inert)
        .map((page) => page.children[0]!.textContent),
    ).toEqual(['Shop']);
    if (reduced) expect(track().style.transition).toBe('none');
  },
);

it('still animates the remaining distance after pulling back from a full-width drag', () => {
  render(1);
  layout(320);
  expect(move(320)).toBe(true);
  drag.onResponderMove(touch(260));
  drag.onResponderRelease(touch(260, 0));
  expect(onSelect.mock.calls).toEqual([[0]]);
  render(0);
  expect(track().style.transition).toBe('transform 180ms ease-out');
  expect(visible()).toEqual(['Clients', 'Calendar']);
});
