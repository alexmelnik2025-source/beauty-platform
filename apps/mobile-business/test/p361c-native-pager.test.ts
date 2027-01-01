import { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PagerSurface } from '../src/PagerSurface.native';

vi.mock('react-native', () => ({ Platform: { OS: 'android' }, View: 'View' }));
vi.mock('react-native-pager-view', () => ({ default: 'PagerView' }));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
let surface: ReturnType<typeof PagerSurface>['props'];
const onSelect = vi.fn();
const native = { setPage: vi.fn(), setScrollEnabled: vi.fn() };

function Probe({ index }: { index: number }) {
  surface = PagerSurface({
    index,
    enabled: true,
    reduced: false,
    onSelect,
    children: ['calendar', 'clients', 'shop'].map((key) => createElement('div', { key })),
  }).props;
  surface.children.props.ref.current = native;
  return null;
}

function render(index: number) {
  act(() => root.render(createElement(Probe, { index })));
}
function drag() {
  surface.children.props.onPageScrollStateChanged({ nativeEvent: { pageScrollState: 'dragging' } });
}
function settle(position: number) {
  surface.children.props.onPageSelected({ nativeEvent: { position } });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  root = createRoot(
    Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument }),
  );
  render(0);
  drag();
  settle(1);
});

afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

it('keeps the next forward swipe active when React confirms the first selection mid-drag', () => {
  drag();
  render(1);
  settle(1);
  settle(2);
  render(2);
  expect(onSelect.mock.calls).toEqual([[1], [2]]);
  expect(native.setPage).not.toHaveBeenCalled();
});

it('keeps a second swipe blocked through the first selection update until both fingers lift', () => {
  drag();
  surface.onStartShouldSetResponderCapture({ nativeEvent: { touches: [{}, {}] } });
  render(1);
  surface.onTouchEnd({ nativeEvent: { touches: [{}] } });
  expect(native.setScrollEnabled.mock.calls).toEqual([[false]]);
  surface.onTouchEnd({ nativeEvent: { touches: [] } });
  settle(2);
  expect(native.setScrollEnabled.mock.calls).toEqual([[false], [true]]);
  expect(onSelect.mock.calls).toEqual([[1]]);

  drag();
  settle(0);
  expect(onSelect.mock.calls).toEqual([[1], [0]]);
});
