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
const point = (pageX: number, pageY = 50) => ({ nativeEvent: { pageX, pageY, locationY: 10 } });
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
  jest.advanceTimersByTime(400);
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

it('does not open a slot or lock the web calendar after horizontal scrolling', () => {
  const node = Object.assign(new EventTarget(), { getBoundingClientRect: () => ({ top: 40 }) });
  const handlers = callbacks();
  const dispose = listenToCalendarGesture(node as unknown as HTMLDivElement, { current: handlers });
  function touch(type: string, clientX: number) {
    const touches = [{ clientX, clientY: 50 }];
    node.dispatchEvent(Object.assign(new Event(type), { touches, changedTouches: touches }));
  }
  touch('touchstart', 100);
  touch('touchmove', 40);
  jest.advanceTimersByTime(400);
  touch('touchend', 40);
  expect(handlers.onLock).not.toHaveBeenCalledWith(true);
  expect(handlers.onDrag).not.toHaveBeenCalled();
  expect(handlers.onTap).not.toHaveBeenCalled();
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
