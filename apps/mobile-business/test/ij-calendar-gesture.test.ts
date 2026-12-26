import { afterEach, expect, it, vi } from 'vitest';
import { listenToCalendarGesture } from '../src/CalendarGesture.web';

function mount() {
  const node = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ left: 20, top: 100, bottom: 160 }),
    setPointerCapture: vi.fn(),
  });
  const handlers = {
    label: '09:00–09:30',
    children: null,
    onLock: vi.fn(),
    onTap: vi.fn(),
    onDrag: vi.fn(),
    onCancel: vi.fn(),
  };
  const dispose = listenToCalendarGesture(node as unknown as HTMLDivElement, { current: handlers });
  const emit = (type: string, data: object) =>
    node.dispatchEvent(Object.assign(new Event(type), data));
  const pointer = (type: string, clientY: number, pointerId = 1) =>
    emit(type, { pointerType: 'mouse', button: 0, clientX: 35, clientY, pointerId });
  return { node, handlers, dispose, emit, pointer };
}

afterEach(() => vi.useRealTimers());

it.each([0, 200])('finishes once at the captured pointer release outside the lane at y=%i', (y) => {
  const { node, handlers, dispose, pointer } = mount();
  pointer('pointerdown', 120);
  expect(node.setPointerCapture).toHaveBeenCalledWith(1);
  pointer('pointermove', 140);
  pointer('pointerup', 135, 2);
  pointer('pointerup', y);
  pointer('lostpointercapture', y);
  expect(handlers.onDrag.mock.calls).toEqual([
    [20, 20, false, 15],
    [20, y - 120, true, 15],
  ]);
  expect(handlers.onLock.mock.calls).toEqual([[false]]);
  expect(handlers.onTap).not.toHaveBeenCalled();
  expect(handlers.onCancel).not.toHaveBeenCalled();
  dispose();
});

it('cancels a lost capture and drops the stale release', () => {
  const { handlers, dispose, pointer } = mount();
  pointer('pointerdown', 120);
  pointer('pointermove', 140);
  pointer('lostpointercapture', 140);
  pointer('pointerup', 180);
  expect(handlers.onCancel).toHaveBeenCalledOnce();
  expect(handlers.onDrag.mock.calls).toEqual([[20, 20, false, 15]]);
  dispose();
});

it('uses the final touch position outside the grid and unlocks scrolling', () => {
  vi.useFakeTimers();
  const { handlers, dispose, emit } = mount();
  emit('touchstart', { touches: [{ clientX: 30, clientY: 110 }] });
  vi.advanceTimersByTime(500);
  emit('touchend', { changedTouches: [{ clientX: 175, clientY: -10 }] });
  expect(handlers.onDrag.mock.calls).toEqual([
    [10, 0, false, 10],
    [10, -120, true, 155],
  ]);
  expect(handlers.onLock.mock.calls).toEqual([[true], [false]]);
  expect(handlers.onTap).not.toHaveBeenCalled();
  dispose();
});

it('keeps a captured mouse drag independent of a touch on the same appointment', () => {
  const { handlers, dispose, emit, pointer } = mount();
  pointer('pointerdown', 120);
  pointer('pointermove', 140);
  const touches = [{ clientX: 45, clientY: 155 }];
  emit('touchstart', { touches });
  emit('touchmove', { touches });
  emit('touchend', { changedTouches: touches });
  pointer('pointerup', 160);
  expect(handlers.onTap).not.toHaveBeenCalled();
  expect(handlers.onDrag.mock.calls).toEqual([
    [20, 20, false, 15],
    [20, 40, true, 15],
  ]);
  dispose();
});
