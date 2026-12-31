import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Vibration } from 'react-native';
import { CalendarGesture } from '../src/CalendarGesture';
import { StaffDragHandle } from '../src/screens/StaffDragHandle';

vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useRef: (current: unknown) => ({ current }),
  useEffect: vi.fn(),
}));
vi.mock('react-native', () => ({
  View: 'View',
  Text: 'Text',
  Platform: { OS: 'android' },
  Vibration: { vibrate: vi.fn() },
  AccessibilityInfo: { isReduceMotionEnabled: async () => true },
}));
vi.mock('../src/ui', () => ({ colors: {} }));

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
});

function touch(pageX = 36, pageY = 120, fingers = 1) {
  return { nativeEvent: { pageX, pageY, locationX: 12, locationY: 22, touches: Array(fingers) } };
}
function calendar() {
  const handlers = { onLock: vi.fn(), onTap: vi.fn(), onDrag: vi.fn(), onCancel: vi.fn() };
  const view = CalendarGesture({ ...handlers, label: '09:00', children: null }).props;
  return { view, ...handlers };
}
function staff() {
  const handlers = { onTap: vi.fn(), onDrag: vi.fn(), onEnd: vi.fn() };
  const view = StaffDragHandle({ ...handlers, active: false }).props;
  return { view, ...handlers };
}

it('keeps a short press at the tolerance boundary and releases a held visit at the screen edge once', () => {
  const { view, onTap, onDrag, onLock } = calendar();
  view.onResponderGrant(touch());
  vi.advanceTimersByTime(499);
  view.onResponderRelease(touch(43, 127));
  expect(onTap.mock.calls).toEqual([[22]]);
  view.onResponderGrant(touch());
  vi.advanceTimersByTime(500);
  expect(view.onResponderTerminationRequest()).toBe(false);
  view.onResponderRelease(touch(0, 0));
  view.onResponderRelease(touch());
  expect(onDrag.mock.calls).toEqual([
    [22, 0, false, 12],
    [22, -120, true, -24],
  ]);
  expect(onLock.mock.calls).toEqual([[false], [true], [false]]);
  expect(view.onResponderTerminationRequest()).toBe(true);
});

it.each([499, 500])(
  'cancels the calendar if a second finger is first seen on move at %i ms',
  (ms) => {
    const { view, onTap, onDrag, onLock, onCancel } = calendar();
    view.onResponderGrant(touch());
    vi.advanceTimersByTime(ms);
    view.onResponderMove(touch(36, 120, 2));
    vi.advanceTimersByTime(500);
    view.onResponderRelease(touch());
    view.onResponderTerminate();
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onTap).not.toHaveBeenCalled();
    expect(onDrag).toHaveBeenCalledTimes(ms === 500 ? 1 : 0);
    expect(onLock).toHaveBeenLastCalledWith(false);
  },
);

it.each([calendar, staff])(
  'never starts a replaced hold after responder termination (%#)',
  (mount) => {
    const { view, onDrag, onTap } = mount();
    view.onResponderGrant(touch());
    vi.advanceTimersByTime(400);
    view.onResponderGrant(touch(0, 0));
    view.onResponderTerminate();
    vi.advanceTimersByTime(600);
    expect(onDrag).not.toHaveBeenCalled();
    expect(onTap).not.toHaveBeenCalled();
    expect(Vibration.vibrate).not.toHaveBeenCalled();
  },
);

it('keeps the staff target at least 44 by 44 and opens the profile once before the hold threshold', () => {
  const { view, onTap, onDrag, onEnd } = staff();
  expect(view.style.width).toBeGreaterThanOrEqual(44);
  expect(view.style.minHeight).toBeGreaterThanOrEqual(44);
  expect(view.style.flexShrink).toBe(0);
  view.onResponderGrant(touch());
  vi.advanceTimersByTime(449);
  view.onResponderRelease(touch(44, 128));
  view.onResponderRelease(touch());
  vi.advanceTimersByTime(500);
  expect(onTap).toHaveBeenCalledOnce();
  expect(onDrag).not.toHaveBeenCalled();
  expect(onEnd).not.toHaveBeenCalled();
});

it.each([0, 640])('uses the final staff position at y=%i before committing the reorder', (y) => {
  const { view, onDrag, onEnd, onTap } = staff();
  view.onResponderGrant(touch());
  vi.advanceTimersByTime(450);
  view.onResponderMove(touch(36, 140));
  view.onResponderRelease(touch(0, y));
  view.onResponderTerminate();
  expect(onDrag.mock.calls).toEqual([[0], [20], [y - 120]]);
  expect(onDrag.mock.invocationCallOrder[2]).toBeLessThan(onEnd.mock.invocationCallOrder[0]!);
  expect(onEnd.mock.calls).toEqual([[false]]);
  expect(onTap).not.toHaveBeenCalled();
});

it('finishes at the last preview without extra movement or delayed work with reduced motion', () => {
  const { view, onDrag, onEnd } = staff();
  view.onResponderGrant(touch());
  vi.advanceTimersByTime(450);
  view.onResponderMove(touch(36, 0));
  view.onResponderRelease(touch(36, 0));
  expect(onDrag.mock.calls).toEqual([[0], [-120]]);
  expect(onEnd.mock.calls).toEqual([[false]]);
  expect(vi.getTimerCount()).toBe(0);
});
