import { afterEach, expect, it, vi } from 'vitest';
import { StaffDragHandle } from '../src/screens/StaffDragHandle';

vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useRef: (current: unknown) => ({ current }),
  useEffect: vi.fn(),
}));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  View: 'View',
  Text: 'Text',
  Vibration: { vibrate: vi.fn() },
}));
vi.mock('../src/ui', () => ({ colors: {} }));

afterEach(() => {
  vi.useRealTimers();
});

function touch(pageY: number, fingers = 1) {
  return { nativeEvent: { pageX: 300, pageY, touches: Array(fingers).fill({}) } };
}

function handle(active = false) {
  vi.useFakeTimers();
  const events: (number | string)[] = [];
  const view = StaffDragHandle({
    active,
    onDrag: (dy) => events.push(dy),
    onEnd: (cancelled) => events.push(cancelled ? 'cancel' : 'commit'),
    onTap: () => events.push('tap'),
  }).props;
  return { view, events };
}

it.each([false, true])(
  'leaves the staff row as the only screen reader target (active %s)',
  (active) => {
    const { view } = handle(active);
    expect(view).toMatchObject({
      accessible: false,
      'aria-hidden': true,
      importantForAccessibility: 'no-hide-descendants',
      style: { flexShrink: 0 },
    });
    expect(view.style.width).toBeGreaterThanOrEqual(44);
    expect(view.style.minHeight).toBeGreaterThanOrEqual(44);
  },
);

it.each(['onResponderTerminate', 'onResponderStart', 'onResponderMove'])(
  'discards an out-of-bounds drag on %s and starts the next drag at its own origin',
  (cancel) => {
    const { view, events } = handle();
    view.onResponderGrant(touch(100));
    vi.advanceTimersByTime(450);
    view.onResponderMove(touch(-20));
    expect(view.onResponderTerminationRequest()).toBe(false);
    view[cancel](touch(-20, 2));
    expect(view.onResponderTerminationRequest()).toBe(true);
    view.onResponderRelease(touch(-50, 0));
    expect(events).toEqual([0, -120, 'cancel']);

    view.onResponderGrant(touch(200));
    vi.advanceTimersByTime(450);
    view.onResponderMove(touch(250));
    view.onResponderRelease(touch(900, 0));
    view.onResponderRelease(touch(900, 0));
    expect(events).toEqual([0, -120, 'cancel', 0, 50, 700, 'commit']);
  },
);

it('cancels the pending hold when a second finger briefly touches before pickup', () => {
  const { view, events } = handle();
  view.onResponderGrant(touch(100));
  vi.advanceTimersByTime(449);
  view.onResponderStart(touch(100, 2));
  vi.advanceTimersByTime(500);
  view.onResponderRelease(touch(100, 0));
  expect(events).toEqual([]);
  view.onResponderGrant(touch(100));
  view.onResponderRelease(touch(100, 0));
  expect(events).toEqual(['tap']);
});
