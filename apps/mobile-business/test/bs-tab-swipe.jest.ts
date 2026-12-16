import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import type { GestureResponderEvent, LayoutChangeEvent } from 'react-native';
import { BusinessTabPager, type MainTab } from '../src/BusinessTabPager';
import { PagerSurface } from '../src/PagerSurface.native';
import { gridId, weekStripId, type PagerProps } from '../src/usePagerDrag';

jest.mock('react-native', () => ({ Platform: { OS: 'ios' }, View: 'View' }));
jest.mock('react-native-pager-view', () => 'PagerView');

const { renderToStaticMarkup } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

function renderResult<T>(render: () => T) {
  let result!: T;
  renderToStaticMarkup(
    createElement(function Probe() {
      result = render();
      return null;
    }),
  );
  return result;
}

const roots: MainTab[] = ['calendar', 'clients', 'shop', 'more'];
function pager(selected: MainTab, onSelect: (id: MainTab) => void, ids = roots): PagerProps {
  return renderResult(() =>
    BusinessTabPager({
      tabs: ids.map((id) => ({ id, label: id })),
      selected,
      onSelect,
      enabled: true,
      children: { calendar: 'calendar', clients: 'clients', shop: 'shop', more: 'more' },
    }),
  ).props;
}

function touch(x: number, ancestor = {}, y = 100): GestureResponderEvent {
  return {
    target: { tagName: 'RN:Text', parentElement: ancestor },
    nativeEvent: { pageX: x, pageY: y, touches: [{}] },
  } as unknown as GestureResponderEvent;
}

it('mounts neighbors, hides inactive panels and maps the actual role-specific tab order', () => {
  const select = jest.fn();
  const views = pager('clients', select).children;
  expect(views.map((view) => (view.props as { 'aria-hidden': boolean })['aria-hidden'])).toEqual([
    true,
    false,
    true,
    true,
  ]);
  expect(views.map((view) => Boolean((view.props as { children: ReactNode }).children))).toEqual([
    true,
    true,
    true,
    false,
  ]);
  const staff = pager('calendar', select, ['calendar', 'more']);
  staff.onSelect(1);
  expect(select.mock.calls).toEqual([['more']]);
});

it('commits native page selection once after dragging and ignores programmatic events', () => {
  const select = jest.fn();
  const props = { ...pager('clients', select), reduced: false };
  const native = renderResult(() => PagerSurface(props)).props.children.props;
  expect(native.scrollEnabled).toBe(true);
  expect(native.offscreenPageLimit).toBe(1);
  const event = { nativeEvent: { position: 2 } };
  native.onPageSelected(event);
  native.onPageScrollStateChanged({ nativeEvent: { pageScrollState: 'dragging' } });
  expect(select).not.toHaveBeenCalled();
  native.onPageSelected(event);
  native.onPageSelected(event);
  expect(select.mock.calls).toEqual([['shop']]);
});

it.each([
  { id: weekStripId },
  { id: gridId },
  { tagName: 'RN:AndroidHorizontalScrollView' },
  { tagName: 'RN:ScrollView', scrollWidth: 520, clientWidth: 320 },
  { tagName: 'RN:TextInput' },
])('leaves the entire gesture to the child under %j', (ancestor) => {
  const select = jest.fn();
  const props = pager('calendar', select);
  const outer = renderResult(() => PagerSurface({ ...props, reduced: false })).props;
  const native = outer.children.props;
  const setScrollEnabled = jest.fn();
  native.ref.current = { setScrollEnabled };
  expect(outer.onStartShouldSetResponderCapture(touch(250, ancestor))).toBe(false);
  expect(setScrollEnabled).toHaveBeenLastCalledWith(false);
  native.onPageScrollStateChanged({ nativeEvent: { pageScrollState: 'dragging' } });
  native.onPageSelected({ nativeEvent: { position: 1 } });
  expect(select).not.toHaveBeenCalled();
  outer.onTouchCancel();
  expect(setScrollEnabled).toHaveBeenLastCalledWith(true);

  const reduced = renderResult(() => PagerSurface({ ...props, reduced: true })).props;
  reduced.onLayout({ nativeEvent: { layout: { width: 320 } } } as LayoutChangeEvent);
  reduced.onStartShouldSetResponderCapture(touch(250, ancestor));
  expect(reduced.onMoveShouldSetResponderCapture(touch(60))).toBe(false);
});

it.each([
  ['calendar', -155, 0, true, 'clients'],
  ['clients', 155, 0, true, 'calendar'],
  ['shop', -155, 0, true, 'more'],
  ['more', -155, 0, true, null],
  ['calendar', -20, 0, true, null],
  ['calendar', -100, 200, true, null],
  ['clients', -155, 0, false, null],
] satisfies [MainTab, number, number, boolean, MainTab | null][])(
  'reduced motion from %s by (%i,%i) enabled=%s selects %s only on release',
  (from, dx, dy, enabled, to) => {
    const select = jest.fn();
    const props = pager(from, select);
    const view = renderResult(() => PagerSurface({ ...props, enabled, reduced: true })).props;
    expect(view.children.props.scrollEnabled).toBe(false);
    view.onLayout({ nativeEvent: { layout: { width: 390 } } } as LayoutChangeEvent);
    const end = touch(195 + dx, {}, 100 + dy);
    view.onStartShouldSetResponderCapture(touch(195));
    const captured = view.onMoveShouldSetResponderCapture(end);
    if (captured) view.onResponderMove(end);
    expect(select).not.toHaveBeenCalled();
    if (captured) view.onResponderRelease(end);
    expect(select.mock.calls).toEqual(to ? [[to]] : []);
  },
);
