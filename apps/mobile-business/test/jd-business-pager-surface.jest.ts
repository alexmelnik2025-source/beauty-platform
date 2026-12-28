import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { PagerSurface } from '../src/PagerSurface';
import { PagerSurface as NativePagerSurface } from '../src/PagerSurface.native';
import type { usePagerDrag } from '../src/usePagerDrag';

type Drag = ReturnType<typeof usePagerDrag>;
let drag: Drag;
function MockView(props: Drag & { children: ReactNode }) {
  drag = props;
  return props.children;
}
jest.mock('react-native', () => ({ Platform: { OS: 'web' }, View: MockView }));
jest.mock('react-native-pager-view', () => () => null);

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
function touch(pageX: number, pageY = 40) {
  const target = { contains: () => true };
  return {
    target,
    currentTarget: target,
    nativeEvent: { pageX, pageY, touches: [{}] },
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

it('previews the next page, selects it on release and allows a swipe back', () => {
  render(0);
  layout(320);
  expect(visible()).toEqual(['Calendar']);
  expect(move(-100)).toBe(true);
  expect(visible()).toEqual(['Calendar', 'Clients']);
  expect(track().style.transform).toBe('translate3d(calc(0% + -100px), 0, 0)');
  expect(onSelect).not.toHaveBeenCalled();
  drag.onResponderRelease(touch(60));
  expect(onSelect.mock.calls).toEqual([[1]]);
  render(1);
  expect(track().style.transform).toBe('translate3d(calc(-100% + 0px), 0, 0)');
  expect(track().children.map((page) => page.inert)).toEqual([true, false]);
  expect(move(100)).toBe(true);
  drag.onResponderRelease(touch(260));
  expect(onSelect.mock.calls).toEqual([[1], [0]]);
});

it.each<[number, number, string]>([
  [0, 100, 'Calendar'],
  [2, -100, 'Shop'],
])('rejects outward motion at index %i', (index, dx, name) => {
  render(index);
  layout(320);
  expect(move(dx)).toBe(false);
  expect(visible()).toEqual([name]);
  expect(onSelect).not.toHaveBeenCalled();
});

it('updates the release threshold after resizing from tablet to 320px', () => {
  render(1);
  layout(1024);
  expect(move(-71)).toBe(true);
  drag.onResponderRelease(touch(89));
  expect(onSelect).not.toHaveBeenCalled();
  expect(track().style.transform).toBe('translate3d(calc(-100% + 0px), 0, 0)');
  layout(320);
  expect(move(-71)).toBe(true);
  drag.onResponderRelease(touch(89));
  expect(onSelect.mock.calls).toEqual([[2]]);
});

it('supports direct tab changes with gestures disabled and retains visited pages', () => {
  render(0, false);
  layout(1024);
  const first = track().children[0];
  expect(move(-120)).toBe(false);
  render(2, false);
  expect(visible()).toEqual(['Shop']);
  expect(track().style.transform).toBe('translate3d(calc(-200% + 0px), 0, 0)');
  expect(track().style.transition).toBe('none');
  expect(first?.inert).toBe(true);
  render(0, false);
  expect(visible()).toEqual(['Calendar']);
  expect(track().children[0]).toBe(first);
  expect(first?.inert).toBe(false);
  expect(onSelect).not.toHaveBeenCalled();
});

it.each([false, true])('discards a swipe across rotation (reduced = %s)', (reduced) => {
  render(1, true, reduced);
  layout(1024);
  expect(move(-71)).toBe(true);
  layout(320);
  drag.onResponderRelease(touch(89));
  expect(onSelect).not.toHaveBeenCalled();
  expect(visible()).toEqual(['Clients']);
  expect(move(-71)).toBe(true);
  drag.onResponderRelease(touch(89));
  expect(onSelect.mock.calls).toEqual([[2]]);
});

it('keeps vertical scrolling vertical even if the finger later moves sideways', () => {
  render(1);
  layout(320);
  drag.onStartShouldSetResponderCapture(touch(160));
  const vertical = touch(155, 100);
  expect(drag.onMoveShouldSetResponderCapture(vertical)).toBe(false);
  expect(drag.onMoveShouldSetResponderCapture(touch(20))).toBe(false);
  expect(visible()).toEqual(['Clients']);
});

it('cancels the preview when a dialog disables swiping before release', () => {
  render(1);
  layout(320);
  expect(move(-120)).toBe(true);
  render(1, false);
  drag.onResponderRelease(touch(40));
  expect(visible()).toEqual(['Clients']);
  expect(onSelect).not.toHaveBeenCalled();
});

it.each([true, false])(
  'tracks native width before enabling reduced motion (initially reduced = %s)',
  (initiallyReduced) => {
    function renderNative(reduced: boolean) {
      act(() =>
        root.render(
          createElement(NativePagerSurface, {
            index: 0,
            enabled: true,
            reduced,
            onSelect,
            children: [
              createElement('div', { key: 'calendar' }),
              createElement('div', { key: 'clients' }),
            ],
          }),
        ),
      );
    }
    if (initiallyReduced) {
      renderNative(true);
      layout(844);
    }
    renderNative(false);
    // Rotation happens while the native recognizer handles swipes.
    layout(320);
    renderNative(true);
    expect(move(-71)).toBe(true);
    drag.onResponderRelease(touch(89));
    expect(onSelect.mock.calls).toEqual([[1]]);
  },
);
