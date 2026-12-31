import { afterEach, expect, it, vi } from 'vitest';
import { listenToCalendarGesture } from '../src/CalendarGesture.web';
import { shiftStart } from '../src/calendarTouch';

const point = { clientX: 35, clientY: 110 };
function mount() {
  const node = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ top: 100, left: 20 }),
    setPointerCapture: vi.fn(),
  });
  const current = {
    label: '09:00',
    children: null,
    onTap: vi.fn(),
    onDrag: vi.fn(),
    onCancel: vi.fn(),
    onLock: vi.fn(),
  };
  const dispose = listenToCalendarGesture(node as unknown as HTMLDivElement, { current });
  const emit = (type: string, data: object) =>
    node.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), data));
  const pointer = (type: string, clientY = point.clientY) =>
    emit(type, { ...point, clientY, pointerId: 5, pointerType: 'mouse', button: 0 });
  function click(detail: number) {
    pointer('pointerdown');
    emit('mousedown', { button: 0, detail });
    pointer('pointerup');
    emit('click', { detail });
  }
  return { ...current, emit, pointer, click, dispose };
}

afterEach(() => vi.useRealTimers());

it('opens once on double click and accepts the next independent click', () => {
  const { click, emit, onTap, onDrag, dispose } = mount();
  click(1);
  click(2);
  emit('dblclick', { detail: 2 });
  expect(onTap.mock.calls).toEqual([[10]]);
  click(1);
  expect(onTap).toHaveBeenCalledTimes(2);
  expect(onDrag).not.toHaveBeenCalled();
  dispose();
});

it.each([false, true])(
  'lets the wheel scroll without committing a stale release (drag=%s)',
  (drag) => {
    const { pointer, emit, onTap, onDrag, onCancel, click, dispose } = mount();
    pointer('pointerdown');
    if (drag) pointer('pointermove', 140);
    expect(emit('wheel', { deltaY: 100 })).toBe(true);
    pointer('pointerup', drag ? 140 : 110);
    expect(onTap).not.toHaveBeenCalled();
    expect(onDrag.mock.calls).toEqual(drag ? [[10, 30, false, 15]] : []);
    expect(onCancel).toHaveBeenCalledOnce();
    click(1);
    expect(onTap).toHaveBeenCalledOnce();
    dispose();
  },
);

it.each([499, 500])('cancels a hold at %i ms even if touchend follows', (ms) => {
  vi.useFakeTimers();
  const { emit, onLock, onDrag, onTap, onCancel, dispose } = mount();
  emit('touchstart', { touches: [point] });
  vi.advanceTimersByTime(ms);
  emit('touchcancel', {});
  vi.advanceTimersByTime(500);
  emit('touchend', { changedTouches: [point] });
  expect(onLock.mock.calls).toEqual(ms === 500 ? [[true], [false]] : [[false]]);
  expect(onDrag.mock.calls).toEqual(ms === 500 ? [[10, 0, false, 15]] : []);
  expect(onCancel).toHaveBeenCalledOnce();
  expect(onTap).not.toHaveBeenCalled();
  dispose();
});

it.each([
  [-900, 0, 30],
  [1200, 1410, 1440],
])(
  'passes the full release delta at y=%i so the visit fits inside the day',
  (clientY, start, end) => {
    vi.useFakeTimers();
    const { emit, onDrag, onLock, dispose } = mount();
    emit('touchstart', { touches: [point] });
    vi.advanceTimersByTime(500);
    expect(emit('touchend', { changedTouches: [{ ...point, clientY }] })).toBe(false);
    expect(onDrag.mock.calls).toEqual([
      [10, 0, false, 15],
      [10, clientY - point.clientY, true, 15],
    ]);
    const visit = { start: 540, end: 570 };
    const delta = onDrag.mock.calls[1]![1];
    expect(shiftStart(visit, visit.start + delta)).toEqual({ start, end });
    expect(onLock.mock.calls).toEqual([[true], [false]]);
    dispose();
  },
);

it('still allows dragging on the second mouse press', () => {
  const { click, pointer, emit, onTap, onDrag, dispose } = mount();
  click(1);
  pointer('pointerdown');
  emit('mousedown', { button: 0, detail: 2 });
  pointer('pointermove', 125);
  pointer('pointerup', 140);
  expect(onTap).toHaveBeenCalledOnce();
  expect(onDrag.mock.calls).toEqual([
    [10, 15, false, 15],
    [10, 30, true, 15],
  ]);
  dispose();
});
