import { act, createElement, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { BusinessTabPager, type MainTab } from '../src/BusinessTabPager';
import { PagerSurface } from '../src/PagerSurface.native';
import type { PagerProps } from '../src/usePagerDrag';

vi.mock('react-native', () => ({ View: 'View', Platform: { OS: 'ios' } }));
vi.mock('react-native-pager-view', () => ({ default: 'PagerView' }));
let reduced = false;
vi.mock('../src/useReducedMotion', () => ({ useReducedMotion: () => reduced }));
const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

function mount() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  root = createRoot(
    Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument }),
  );
  const select = vi.fn();
  const setPageWithoutAnimation = vi.fn();
  const setPage = vi.fn();
  let surface: PagerProps;
  let native: ReturnType<typeof PagerSurface>['props'];
  function Probe({
    selected,
    enabled,
    content,
  }: {
    selected: MainTab;
    enabled: boolean;
    content: ReactNode;
  }) {
    surface = BusinessTabPager({
      tabs: [
        { id: 'calendar', label: 'Calendar' },
        { id: 'clients', label: 'Clients' },
        { id: 'more', label: 'More' },
      ],
      selected,
      enabled,
      onSelect: select,
      children: { calendar: null, clients: content, shop: null, more: null },
    }).props;
    native = PagerSurface(surface).props;
    return null;
  }
  function render(selected: MainTab, enabled = true, reduce = false, content: ReactNode = null) {
    reduced = reduce;
    act(() => root.render(createElement(Probe, { selected, enabled, content })));
    const pager = native.children.props;
    pager.ref.current = { setPage, setPageWithoutAnimation };
    native.onLayout({ nativeEvent: { layout: { width: 320 } } });
    return surface.children.map(
      (panel) =>
        panel.props as { 'aria-hidden': boolean; 'aria-label': string; pointerEvents: string },
    );
  }
  return {
    render,
    select,
    setPage,
    setPageWithoutAnimation,
    start: () =>
      native.children.props.onPageScrollStateChanged({
        nativeEvent: { pageScrollState: 'dragging' },
      }),
    finish: (position: number) =>
      native.children.props.onPageSelected({ nativeEvent: { position } }),
  };
}

it.each([
  [false, false],
  [true, true],
])(
  'restores the selected tab after an interrupted swipe (enabled %s, reduced %s)',
  (enabled, reduced) => {
    const p = mount();
    p.render('calendar');
    p.start();
    p.render('calendar', enabled, reduced);
    p.finish(1);
    p.finish(0);
    expect(p.setPageWithoutAnimation.mock.calls).toEqual([[0]]);
    expect(p.setPage).not.toHaveBeenCalled();
    expect(p.select).not.toHaveBeenCalled();
    p.render('calendar');
    p.start();
    p.finish(1);
    p.finish(1);
    p.start();
    p.finish(0);
    expect(p.select.mock.calls).toEqual([['clients'], ['calendar']]);
  },
);

it('keeps focus on the new tab when the previous panel finishes loading', () => {
  const p = mount();
  p.render('clients');
  p.start();
  p.render('more', true, true);
  p.finish(0);
  const panels = p.render('more', true, true, 'Late data');
  expect(panels.filter((panel) => !panel['aria-hidden'])).toEqual([
    expect.objectContaining({ 'aria-label': 'More', pointerEvents: 'auto' }),
  ]);
  expect(panels[1]?.pointerEvents).toBe('none');
  expect(p.select).not.toHaveBeenCalled();
  expect(p.setPageWithoutAnimation.mock.calls).toEqual([[2], [2]]);
});
