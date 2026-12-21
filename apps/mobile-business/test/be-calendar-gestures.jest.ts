import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import { CalendarGesture } from '../src/CalendarGesture';
import { listenToCalendarGesture } from '../src/CalendarGesture.web';
import { StaffDragHandle } from '../src/screens/StaffDragHandle';

jest.mock('react-native', () => ({
  View: 'View',
  Text: 'Text',
  Platform: { OS: 'ios' },
  Vibration: { vibrate: jest.fn() },
}));
jest.mock('../src/ui', () => ({ colors: {} }));

const { renderToStaticMarkup } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
function render<T>(component: () => T) {
  let result!: T;
  renderToStaticMarkup(
    createElement(function Probe() {
      result = component();
      return null;
    }),
  );
  return result;
}
const point = (pageX: number, pageY = 50) => ({
  nativeEvent: { pageX, pageY, locationX: 20, locationY: 10 },
});
function callbacks() {
  return {
    onTap: jest.fn(),
    onDrag: jest.fn(),
    onCancel: jest.fn(),
    onLock: jest.fn(),
    label: 'Wolny czas 09:00–10:00',
    children: null,
  };
}
beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

it('cancels a native horizontal swipe before hold and keeps screen reader activation available', () => {
  const handlers = callbacks();
  const view = render(() => CalendarGesture(handlers)).props;
  view.onResponderGrant(point(100));
  view.onResponderMove(point(40));
  jest.advanceTimersByTime(550);
  view.onResponderRelease(point(100));
  expect(handlers.onCancel).toHaveBeenCalledTimes(1);
  expect(handlers.onDrag).not.toHaveBeenCalled();
  expect(handlers.onTap).not.toHaveBeenCalled();
  expect(view.accessibilityLabel).toBe(handlers.label);
  expect(view.accessibilityActions).toContainEqual({ name: 'activate' });
  for (const actionName of ['unknown', 'activate'])
    view.onAccessibilityAction({ nativeEvent: { actionName } });
  expect(handlers.onTap.mock.calls).toEqual([[0]]);
});

it('requires a stationary half-second for empty space and tracks a held visit across columns', () => {
  const handlers = callbacks();
  const slot = render(() => CalendarGesture({ ...handlers, holdOnly: true })).props;
  slot.onResponderGrant(point(100));
  jest.advanceTimersByTime(499);
  slot.onResponderRelease(point(100));
  slot.onResponderGrant(point(100));
  slot.onResponderMove(point(100, 25));
  jest.advanceTimersByTime(550);
  slot.onResponderRelease(point(100, 25));
  expect(handlers.onTap).not.toHaveBeenCalled();
  expect(handlers.onDrag).not.toHaveBeenCalled();
  slot.onResponderGrant(point(100));
  jest.advanceTimersByTime(500);
  slot.onResponderRelease(point(100));
  expect(handlers.onDrag.mock.calls).toEqual([
    [10, 0, false, 20],
    [10, 0, true, 20],
  ]);
  const visit = render(() => CalendarGesture(handlers)).props;
  visit.onResponderGrant(point(100));
  visit.onResponderRelease(point(100));
  visit.onResponderGrant(point(100));
  jest.advanceTimersByTime(500);
  visit.onResponderMove(point(210, 80));
  expect(handlers.onDrag).toHaveBeenLastCalledWith(10, 30, false, 130);
  visit.onResponderRelease(point(220, 90));
  expect(handlers.onDrag).toHaveBeenLastCalledWith(10, 40, true, 140);
  expect(handlers.onTap.mock.calls).toEqual([[10]]);
  expect(handlers.onLock).toHaveBeenLastCalledWith(false);
});

it('does not open a slot or lock the web calendar after horizontal scrolling', () => {
  const node = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ top: 40, left: 80 }),
  });
  const handlers = callbacks();
  const ref = { current: { ...handlers, holdOnly: true } };
  const dispose = listenToCalendarGesture(node as unknown as HTMLDivElement, ref);
  function touch(type: string, clientX: number) {
    const touches = [{ clientX, clientY: 50 }];
    node.dispatchEvent(Object.assign(new Event(type), { touches, changedTouches: touches }));
  }
  touch('touchstart', 100);
  touch('touchmove', 40);
  jest.advanceTimersByTime(550);
  touch('touchend', 40);
  expect(handlers.onLock).not.toHaveBeenCalledWith(true);
  expect(handlers.onDrag).not.toHaveBeenCalled();
  expect(handlers.onTap).not.toHaveBeenCalled();
  touch('touchstart', 100);
  touch('touchend', 102);
  expect(handlers.onTap).not.toHaveBeenCalled();
  ref.current.holdOnly = false;
  touch('touchstart', 100);
  touch('touchend', 102);
  expect(handlers.onTap.mock.calls).toEqual([[10]]);
  dispose();
});

it('ignores a swipe on the staff handle and still allows a subsequent held reorder', () => {
  const onTap = jest.fn(),
    onDrag = jest.fn(),
    onEnd = jest.fn();
  const view = render(() => StaffDragHandle({ active: false, onTap, onDrag, onEnd })).props;
  expect(view.accessible).toBe(false);
  view.onResponderGrant(point(100));
  view.onResponderMove(point(60));
  jest.advanceTimersByTime(450);
  view.onResponderRelease();
  expect(onTap).not.toHaveBeenCalled();
  expect(onDrag).not.toHaveBeenCalled();
  expect(onEnd).not.toHaveBeenCalled();
  view.onResponderGrant(point(100));
  jest.advanceTimersByTime(450);
  view.onResponderMove(point(99, 80));
  view.onResponderRelease();
  expect(onDrag.mock.calls).toEqual([[0], [30]]);
  expect(onEnd.mock.calls).toEqual([[false]]);
});
