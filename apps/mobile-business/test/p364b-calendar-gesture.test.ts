import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CalendarGesture } from '../src/CalendarGesture';
import { listenToCalendarGesture } from '../src/CalendarGesture.web';

vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useRef: (current: unknown) => ({ current }),
  useEffect: vi.fn(),
}));
vi.mock('react-native', () => ({
  View: 'View',
  AccessibilityInfo: { isReduceMotionEnabled: async () => true },
}));

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(prefers-reduced-motion: reduce)',
  }));
  vi.stubGlobal('requestAnimationFrame', vi.fn());
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function handlers() {
  return {
    label: '09:00',
    children: null,
    onTap: vi.fn(),
    onDrag: vi.fn(),
    onLock: vi.fn(),
    onCancel: vi.fn(),
  };
}

function nativeGesture() {
  const callbacks = handlers();
  const view = CalendarGesture(callbacks).props;
  const point = (pageX: number, pageY: number) => ({
    nativeEvent: { pageX, pageY, locationX: pageX - 100, locationY: pageY - 200 },
  });
  return {
    ...callbacks,
    start: () => view.onResponderGrant(point(120, 230)),
    move: (x: number, y: number) => view.onResponderMove(point(x, y)),
    release: (x: number, y: number) => view.onResponderRelease(point(x, y)),
    cancel: () => view.onResponderTerminate(),
    dispose: () => {},
  };
}

function webGesture() {
  const current = handlers();
  const node = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ left: 100, top: 200 }),
  });
  const dispose = listenToCalendarGesture(node as unknown as HTMLDivElement, { current });
  function touch(type: string, clientX: number, clientY: number) {
    const point = { clientX, clientY };
    node.dispatchEvent(
      Object.assign(new Event(type, { cancelable: true }), {
        touches: type === 'touchstart' || type === 'touchmove' ? [point] : [],
        changedTouches: [point],
      }),
    );
  }
  return {
    ...current,
    start: () => touch('touchstart', 120, 230),
    move: (x: number, y: number) => touch('touchmove', x, y),
    release: (x: number, y: number) => touch('touchend', x, y),
    cancel: () => touch('touchcancel', 60, 150),
    dispose,
  };
}

for (const mount of [nativeGesture, webGesture]) {
  it(`${mount.name} cancels outside the grid and gives the next short press its own timer`, () => {
    const g = mount();
    g.start();
    vi.advanceTimersByTime(500);
    g.move(60, 150);
    g.cancel();
    g.release(120, 230);
    expect(g.onCancel).toHaveBeenCalledOnce();
    expect(g.onLock.mock.calls).toEqual([[true], [false]]);
    expect(g.onTap).not.toHaveBeenCalled();
    g.start();
    vi.advanceTimersByTime(499);
    g.release(122, 233);
    vi.advanceTimersByTime(1);
    expect(g.onTap.mock.calls).toEqual([[30]]);
    expect(g.onDrag.mock.calls).toEqual([
      [30, 0, false, 20],
      [30, -80, false, -40],
    ]);
    g.dispose();
  });

  it(`${mount.name} commits a returning drag immediately with reduced motion`, () => {
    const g = mount();
    g.start();
    vi.advanceTimersByTime(500);
    g.move(60, 150);
    g.move(140, 250);
    g.release(150, 260);
    expect(g.onDrag.mock.calls).toEqual([
      [30, 0, false, 20],
      [30, -80, false, -40],
      [30, 20, false, 40],
      [30, 30, true, 50],
    ]);
    expect(g.onLock.mock.calls).toEqual([[true], [false]]);
    expect(g.onTap).not.toHaveBeenCalled();
    expect(g.onCancel).not.toHaveBeenCalled();
    expect(requestAnimationFrame).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    g.dispose();
  });
}
