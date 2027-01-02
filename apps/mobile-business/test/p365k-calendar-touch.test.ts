import { afterEach, expect, it, vi } from 'vitest';
import { listenToCalendarGesture } from '../src/CalendarGesture.web';
import { gridScale } from '../src/calendarLoad';
import { freeRanges, placeSlot, slotAbove } from '../src/calendarTouch';

const step = 15;
const scale = gridScale(1.3, step);
const gaps = freeRanges([{ start: 540, end: 780 }], [{ start: 701, end: 736 }], step);

function freeSlot() {
  vi.useFakeTimers();
  const top = 80;
  const node = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ top, left: 20 }),
    setPointerCapture: vi.fn(),
  });
  const point = (minute: number) => ({
    clientX: 45,
    clientY: top + (minute - 540) * scale,
  });
  const tap = vi.fn((y: number) => placeSlot(gaps, 540 + y / scale, step));
  const drag = vi.fn((y: number, dy: number, released: boolean) => ({
    span: slotAbove(gaps, 540 + (y + dy) / scale, step),
    released,
  }));
  const onCancel = vi.fn();
  const onLock = vi.fn();
  const dispose = listenToCalendarGesture(node as unknown as HTMLDivElement, {
    current: {
      label: '09:00–11:30',
      children: null,
      holdOnly: true,
      onTap: tap,
      onDrag: drag,
      onCancel,
      onLock,
    },
  });
  const emit = (type: string, data: object) =>
    node.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), data));
  const start = () => emit('touchstart', { touches: [point(608)] });
  const end = (minute = 608) => emit('touchend', { changedTouches: [point(minute)] });
  return { start, end, emit, point, tap, drag, onCancel, onLock, dispose };
}

afterEach(() => vi.useRealTimers());

it('ignores a short touch but anchors a click and a hold on opposite sides of the same rounded time', () => {
  const { start, end, emit, point, tap, drag, dispose } = freeSlot();
  start();
  vi.advanceTimersByTime(499);
  end();
  vi.advanceTimersByTime(1);
  expect(tap).not.toHaveBeenCalled();
  expect(drag).not.toHaveBeenCalled();

  const mouse = { ...point(608), pointerType: 'mouse', pointerId: 1, button: 0 };
  emit('pointerdown', mouse);
  emit('pointerup', mouse);
  expect(tap).toHaveReturnedWith({ start: 615, end: 675 });

  start();
  vi.advanceTimersByTime(500);
  expect(end()).toBe(false);
  expect(drag.mock.results.map(({ value }) => value)).toEqual([
    { span: { start: 555, end: 615 }, released: false },
    { span: { start: 555, end: 615 }, released: true },
  ]);
  expect(tap).toHaveBeenCalledOnce();
  dispose();
});

it.each([
  [480, 540, 600],
  [840, 750, 780],
])(
  'fits a hold released beyond the shift at minute %i into the nearest free range',
  (minute, from, until) => {
    const { start, end, drag, dispose } = freeSlot();
    start();
    vi.advanceTimersByTime(500);
    end(minute);
    expect(drag).toHaveLastReturnedWith({ span: { start: from, end: until }, released: true });
    dispose();
  },
);

it.each(['second finger', 'touchcancel'])(
  'drops a moved preview on %s and accepts a fresh hold',
  (reason) => {
    const { start, end, emit, point, tap, drag, onCancel, onLock, dispose } = freeSlot();
    start();
    vi.advanceTimersByTime(500);
    emit('touchmove', { touches: [point(770)] });
    expect(drag).toHaveLastReturnedWith({ span: { start: 750, end: 780 }, released: false });
    if (reason === 'second finger') emit('touchstart', { touches: [point(770), point(550)] });
    else emit('touchcancel', {});
    end(770);
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onLock.mock.calls).toEqual([[true], [false]]);
    expect(drag).toHaveBeenCalledTimes(2);
    expect(tap).not.toHaveBeenCalled();

    start();
    vi.advanceTimersByTime(500);
    end();
    expect(drag).toHaveLastReturnedWith({ span: { start: 555, end: 615 }, released: true });
    dispose();
  },
);
