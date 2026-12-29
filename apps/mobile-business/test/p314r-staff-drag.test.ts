import { afterEach, expect, it, vi } from 'vitest';
import { StaffDragHandle } from '../src/screens/StaffDragHandle';

let unmount: () => void;
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useRef: (current: unknown) => ({ current }),
  useEffect: (setup: () => () => void) => {
    unmount = setup();
  },
}));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  Text: 'Text',
  View: 'View',
  Vibration: { vibrate: vi.fn() },
}));
vi.mock('../src/ui', () => ({ colors: {} }));

afterEach(() => {
  vi.useRealTimers();
});

function handle() {
  vi.useFakeTimers();
  const callbacks = { onDrag: vi.fn(), onTap: vi.fn(), onEnd: vi.fn() };
  const view = StaffDragHandle({ ...callbacks, active: false }).props;
  view.onResponderGrant({ nativeEvent: { pageX: 20, pageY: 100 } });
  return { view, ...callbacks };
}

it('cancels the active drag once when the handle disappears before release', () => {
  const { view, onDrag, onTap, onEnd } = handle();
  vi.advanceTimersByTime(450);
  expect(onDrag).toHaveBeenCalledWith(0);
  unmount();
  expect(onEnd.mock.calls).toEqual([[true]]);
  view.onResponderRelease();
  expect(onEnd.mock.calls).toEqual([[true]]);
  expect(onTap).not.toHaveBeenCalled();
});

it('discards a pending tap and long press when the handle disappears', () => {
  const { view, onDrag, onTap, onEnd } = handle();
  vi.advanceTimersByTime(449);
  unmount();
  vi.advanceTimersByTime(500);
  view.onResponderRelease();
  expect(onDrag).not.toHaveBeenCalled();
  expect(onTap).not.toHaveBeenCalled();
  expect(onEnd).not.toHaveBeenCalled();
});

it('keeps a non-shrinking touch target and leaves accessible actions to the staff row', () => {
  const { view } = handle();
  expect(view.style.width).toBeGreaterThanOrEqual(44);
  expect(view.style.minHeight).toBeGreaterThanOrEqual(44);
  expect(view.style.flexShrink).toBe(0);
  expect(view.accessible).toBe(false);
  expect(view['aria-hidden']).toBe(true);
  expect(view.importantForAccessibility).toBe('no-hide-descendants');
  unmount();
});
