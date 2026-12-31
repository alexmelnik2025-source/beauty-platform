import { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BusinessTabPager, type MainTab } from '../src/BusinessTabPager';
import { PagerSurface } from '../src/PagerSurface.native';

vi.mock('react-native', () => ({ Platform: { OS: 'ios' }, View: 'View' }));
vi.mock('react-native-pager-view', () => ({ default: 'PagerView' }));
vi.mock('../src/useReducedMotion', () => ({ useReducedMotion: () => false }));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
let surface: ReturnType<typeof PagerSurface>['props'];
const native = { setScrollEnabled: vi.fn(), setPage: vi.fn(), setPageWithoutAnimation: vi.fn() };
const select = vi.fn();
const tabs = [
  { id: 'calendar', label: 'Calendar' },
  { id: 'clients', label: 'Clients' },
] as const;

function Probe({ selected, reduced }: { selected: MainTab; reduced: boolean }) {
  const panels = BusinessTabPager({
    selected,
    tabs,
    enabled: true,
    onSelect: select,
    children: { calendar: null, clients: null, shop: null, more: null },
  });
  surface = PagerSurface({ ...panels.props, reduced }).props;
  surface.children.props.ref.current = native;
  return null;
}
function render(selected: MainTab, reduced = false) {
  act(() => root.render(createElement(Probe, { selected, reduced })));
}
function touch(pageX: number) {
  return { nativeEvent: { pageX, pageY: 40, touches: [{}] } };
}
function startNativeDrag() {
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
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

it('restores scrolling after a cancelled iOS back gesture without accepting its late selection', () => {
  render('calendar');
  expect(surface.onStartShouldSetResponderCapture(touch(20))).toBe(false);
  startNativeDrag();
  surface.onTouchCancel();
  settle(1);
  expect(native.setScrollEnabled.mock.calls).toEqual([[false], [true]]);
  expect(select).not.toHaveBeenCalled();

  surface.onStartShouldSetResponderCapture(touch(21));
  startNativeDrag();
  settle(-1);
  settle(2);
  settle(1);
  expect(select.mock.calls).toEqual([['clients']]);
});

it('keeps the active labelled panel when motion is reduced mid-swipe and the native page settles late', () => {
  render('calendar');
  surface.onLayout({ nativeEvent: { layout: { width: 320 } } });
  startNativeDrag();
  render('calendar', true);
  expect(surface.children.props.scrollEnabled).toBe(false);
  settle(1);
  expect(native.setPageWithoutAnimation.mock.calls).toEqual([[0]]);
  expect(select).not.toHaveBeenCalled();

  surface.onStartShouldSetResponderCapture(touch(200));
  expect(surface.onMoveShouldSetResponderCapture(touch(120))).toBe(true);
  surface.onResponderRelease(touch(-10));
  expect(select.mock.calls).toEqual([['clients']]);
  render('clients', true);
  expect(native.setPageWithoutAnimation.mock.calls).toEqual([[0], [1]]);
  expect(native.setPage).not.toHaveBeenCalled();
  expect(surface.children.props.children).toMatchObject([
    { props: { 'aria-label': 'Calendar', accessibilityElementsHidden: true, 'aria-hidden': true } },
    {
      props: { 'aria-label': 'Clients', accessibilityElementsHidden: false, 'aria-hidden': false },
    },
  ]);
});

it.each(tabs)('rejects outward and terminated swipes on $id with reduced motion', ({ id }) => {
  render(id, true);
  surface.onLayout({ nativeEvent: { layout: { width: 320 } } });
  const outward = id === 'calendar' ? 350 : -30;
  const inward = 320 - outward;
  surface.onStartShouldSetResponderCapture(touch(160));
  expect(surface.onMoveShouldSetResponderCapture(touch(outward))).toBe(false);
  surface.onStartShouldSetResponderCapture(touch(160));
  expect(surface.onMoveShouldSetResponderCapture(touch(inward))).toBe(true);
  surface.onResponderTerminate();
  surface.onResponderRelease(touch(inward));
  expect(select).not.toHaveBeenCalled();
  expect(native.setPageWithoutAnimation).not.toHaveBeenCalled();
});
