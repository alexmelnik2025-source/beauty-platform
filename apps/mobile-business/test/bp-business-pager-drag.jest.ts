import { afterEach, expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import { BusinessTabPager } from '../src/BusinessTabPager';
import { PagerSurface } from '../src/PagerSurface.native';
import { StaffDragHandle } from '../src/screens/StaffDragHandle';

jest.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  View: 'View',
  Text: 'Text',
  Vibration: { vibrate: jest.fn() },
}));
jest.mock('react-native-pager-view', () => 'PagerView');
jest.mock('../src/ui', () => ({ colors: {} }));

const { renderToStaticMarkup } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
function probe<T>(render: () => T) {
  let result!: T;
  renderToStaticMarkup(
    createElement(function Probe() {
      result = render();
      return null;
    }),
  );
  return result;
}
afterEach(() => {
  jest.useRealTimers();
});

it('ignores stale positions and repeated selection with a restricted tab list', () => {
  const onSelect = jest.fn();
  const props = probe(() =>
    BusinessTabPager({
      tabs: [
        { id: 'calendar', label: 'Calendar' },
        { id: 'more', label: 'More' },
      ],
      selected: 'calendar',
      enabled: true,
      onSelect,
      children: { calendar: null, clients: null, shop: null, more: null },
    }),
  ).props;
  for (const i of [-1, 0, 2]) props.onSelect(i);
  const view = probe(() => PagerSurface({ ...props, reduced: false })).props.children.props;
  view.onPageScrollStateChanged({ nativeEvent: { pageScrollState: 'dragging' } });
  for (const position of [-1, 2, 1, 1]) view.onPageSelected({ nativeEvent: { position } });
  expect(onSelect.mock.calls).toEqual([['more']]);
});
function touch(y: number, count = 1) {
  return {
    nativeEvent: { pageX: 100, pageY: y, touches: Array.from({ length: count }, () => ({})) },
  };
}
function handle() {
  jest.useFakeTimers();
  const callbacks = { onDrag: jest.fn(), onTap: jest.fn(), onEnd: jest.fn() };
  const view = probe(() => StaffDragHandle({ ...callbacks, active: false })).props;
  expect(view.onStartShouldSetResponder(touch(100, 2))).toBe(false);
  view.onResponderGrant(touch(100));
  return { view, ...callbacks };
}
it('opens a profile only for a tap without movement before pickup', () => {
  const { view, onDrag, onTap, onEnd } = handle();
  jest.advanceTimersByTime(449);
  view.onResponderRelease();
  view.onResponderGrant(touch(100));
  view.onResponderMove(touch(109));
  jest.advanceTimersByTime(500);
  view.onResponderRelease();
  expect(onTap).toHaveBeenCalledTimes(1);
  expect(onDrag).not.toHaveBeenCalled();
  expect(onEnd).not.toHaveBeenCalled();
});
it.each(['release', 'terminate', 'second touch'])(
  'ends a long press exactly once on %s',
  (reason) => {
    const { view, onDrag, onTap, onEnd } = handle();
    jest.advanceTimersByTime(450);
    expect(view.onResponderTerminationRequest()).toBe(false);
    view.onResponderMove(touch(-800));
    if (reason === 'terminate') view.onResponderTerminate();
    if (reason === 'second touch') view.onResponderStart(touch(100, 2));
    view.onResponderRelease();
    expect(onDrag.mock.calls).toEqual([[0], [-900]]);
    expect(onEnd.mock.calls).toEqual([[reason !== 'release']]);
    expect(onTap).not.toHaveBeenCalled();
  },
);

it.each([false, true])(
  'leaves the iOS back gesture at the left edge alone (reduced = %s)',
  (reduced) => {
    const onSelect = jest.fn();
    const surface = probe(() =>
      PagerSurface({
        index: 1,
        enabled: true,
        reduced,
        onSelect,
        children: ['calendar', 'clients'].map((key) => createElement('div', { key })),
      }),
    ).props;
    const pager = surface.children.props;
    surface.onLayout?.({ nativeEvent: { layout: { width: 320 } } });
    function swipe(pageX: number) {
      surface.onStartShouldSetResponderCapture({
        nativeEvent: { ...touch(50).nativeEvent, pageX },
      });
      if (reduced) {
        if (surface.onMoveShouldSetResponderCapture(touch(50)))
          surface.onResponderRelease(touch(50));
      } else {
        pager.onPageScrollStateChanged({ nativeEvent: { pageScrollState: 'dragging' } });
        surface.onTouchEnd(touch(50, 0));
        pager.onPageSelected({ nativeEvent: { position: 0 } });
      }
    }
    swipe(4);
    expect(onSelect).not.toHaveBeenCalled();
    swipe(25);
    expect(onSelect.mock.calls).toEqual([[0]]);
  },
);

it.each([{ tagName: 'TextInput' }, { id: 'calendar-staff-grid' }])(
  'keeps gestures inside %o with their owner',
  (parentElement) => {
    const onSelect = jest.fn();
    const surface = probe(() =>
      PagerSurface({
        index: 0,
        enabled: true,
        reduced: false,
        onSelect,
        children: ['calendar', 'clients'].map((key) => createElement('div', { key })),
      }),
    ).props;
    const pager = surface.children.props;
    surface.onStartShouldSetResponderCapture({ ...touch(50), target: { parentElement } });
    pager.onPageScrollStateChanged({ nativeEvent: { pageScrollState: 'dragging' } });
    surface.onTouchEnd(touch(50, 0));
    pager.onPageSelected({ nativeEvent: { position: 1 } });
    expect(onSelect).not.toHaveBeenCalled();
  },
);

it('does not open a profile when a quick swipe ends away from the handle without a move event', () => {
  const { view, onTap, onDrag } = handle();
  view.onResponderRelease(touch(150));
  jest.advanceTimersByTime(500);
  expect(onTap).not.toHaveBeenCalled();
  expect(onDrag).not.toHaveBeenCalled();
});
