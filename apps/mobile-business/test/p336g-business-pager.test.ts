import { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BusinessTabPager, type MainTab } from '../src/BusinessTabPager';
import { PagerSurface as NativeSurface } from '../src/PagerSurface.native';
import { PagerSurface as WebSurface } from '../src/PagerSurface';
import { useTabPage } from '../src/tabPage';
import type { PagerProps } from '../src/usePagerDrag';

vi.mock('react-native', () => ({ View: 'View', Platform: { OS: 'web' } }));
vi.mock('../src/useReducedMotion', () => ({ useReducedMotion: () => false }));
vi.mock('react-native-pager-view', () => ({ default: 'PagerView' }));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
const select = vi.fn();
const tabs = [
  { id: 'calendar', label: 'Calendar' },
  { id: 'clients', label: 'Clients' },
  { id: 'more', label: 'More' },
] as const;
let surface: PagerProps;
function Profile() {
  useTabPage(true);
  return null;
}
function panels(selected: MainTab, nested = false) {
  surface = BusinessTabPager({
    tabs,
    selected,
    enabled: true,
    onSelect: select,
    children: {
      calendar: null,
      clients: nested ? createElement(Profile) : null,
      shop: null,
      more: null,
    },
  }).props;
  return surface;
}
beforeEach(() => {
  select.mockClear();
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

it.each([2, 0])(
  'keeps the second native swipe to page %i across the first selection commit',
  (destination) => {
    let pager: ReturnType<typeof NativeSurface>['props'];
    function Probe({ selected }: { selected: MainTab }) {
      pager = NativeSurface(panels(selected)).props.children.props;
      return null;
    }
    const render = (selected: MainTab) =>
      act(() => root.render(createElement(Probe, { selected })));
    const start = () =>
      pager.onPageScrollStateChanged({ nativeEvent: { pageScrollState: 'dragging' } });
    const finish = (position: number) => pager.onPageSelected({ nativeEvent: { position } });
    render('calendar');
    start();
    finish(1);
    start();
    render('clients');
    finish(1);
    finish(destination);
    finish(destination);
    expect(select.mock.calls).toEqual([['clients'], [tabs[destination]!.id]]);
  },
);

it('locks swiping only while the nested panel is active and exposes its full label', () => {
  function Probe({ selected }: { selected: MainTab }) {
    const { children } = panels(selected, true);
    return children.map((page) => (page.props as { children: ReactNode }).children);
  }
  const render = (selected: MainTab) => act(() => root.render(createElement(Probe, { selected })));
  render('clients');
  expect(surface.enabled).toBe(false);
  render('more');
  expect(surface.enabled).toBe(true);
  expect(surface.children.map((page) => page.props)).toMatchObject([
    { 'aria-hidden': true, pointerEvents: 'none' },
    { 'aria-hidden': true, pointerEvents: 'none' },
    { 'aria-hidden': false, pointerEvents: 'auto', 'aria-label': 'More', role: 'tabpanel' },
  ]);
});

it('cancels the web preview on resize, retries at 320px and respects both edges', () => {
  const track = { style: { transform: '' }, appendChild: vi.fn() };
  vi.stubGlobal('document', {
    documentElement: { style: {} },
    createElement: () => ({ nodeType: 1, style: {}, remove: vi.fn() }),
  });
  let drag: ReturnType<typeof WebSurface>['props'];
  function Probe({ selected }: { selected: MainTab }) {
    drag = WebSurface(panels(selected)).props;
    drag.children.props.ref.current = track;
    return null;
  }
  const render = (selected: MainTab) => act(() => root.render(createElement(Probe, { selected })));
  const layout = (width: number) => drag.onLayout({ nativeEvent: { layout: { width } } });
  const target = { contains: () => true };
  const touch = (pageX: number) => ({
    target,
    currentTarget: target,
    nativeEvent: { pageX, pageY: 40, touches: [{}] },
  });
  function move(x: number) {
    drag.onStartShouldSetResponderCapture(touch(160));
    const captured = drag.onMoveShouldSetResponderCapture(touch(x));
    if (captured) drag.onResponderMove(touch(x));
    return captured;
  }
  render('calendar');
  layout(640);
  expect(move(260)).toBe(false);
  expect(move(60)).toBe(true);
  layout(320);
  expect(track.style.transform).toContain('0% + 0px');
  drag.onResponderRelease(touch(60));
  expect(select).not.toHaveBeenCalled();
  expect(move(89)).toBe(true);
  drag.onResponderRelease(touch(89));
  render('clients');
  expect(move(60)).toBe(true);
  drag.onResponderRelease(touch(60));
  render('more');
  expect(move(60)).toBe(false);
  expect(select.mock.calls).toEqual([['clients'], ['more']]);
});
