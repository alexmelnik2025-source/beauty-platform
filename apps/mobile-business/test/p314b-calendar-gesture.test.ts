import { afterEach, expect, it, vi } from 'vitest';
import { listenToCalendarGesture } from '../src/CalendarGesture.web';

function mount() {
  vi.useFakeTimers();
  const window = new EventTarget();
  const ownerDocument = Object.assign(new EventTarget(), { defaultView: window });
  const node = Object.assign(new EventTarget(), {
    ownerDocument,
    getBoundingClientRect: () => ({ top: 100, left: 20 }),
    setPointerCapture: vi.fn(),
  });
  const handlers = {
    label: '09:00',
    children: null,
    onTap: vi.fn(),
    onDrag: vi.fn(),
    onCancel: vi.fn(),
    onLock: vi.fn(),
  };
  const dispose = listenToCalendarGesture(node as unknown as HTMLDivElement, { current: handlers });
  const emit = (type: string, data: object) =>
    node.dispatchEvent(Object.assign(new Event(type), data));
  const pointer = (type: string, clientY: number) =>
    emit(type, { pointerType: 'mouse', button: 0, pointerId: 1, clientX: 35, clientY });
  const blur = () => window.dispatchEvent(new Event('blur'));
  return { handlers, dispose, emit, pointer, blur, ownerDocument };
}

afterEach(() => vi.useRealTimers());

const finger = { clientX: 35, clientY: 110 };

it('drops a pending hold when the window loses focus and accepts the next tap', () => {
  const { handlers, dispose, emit, blur } = mount();
  emit('touchstart', { touches: [finger] });
  vi.advanceTimersByTime(499);
  blur();
  vi.advanceTimersByTime(500);
  emit('touchend', { changedTouches: [finger] });
  expect(handlers.onDrag).not.toHaveBeenCalled();
  expect(handlers.onLock).not.toHaveBeenCalledWith(true);
  expect(handlers.onTap).not.toHaveBeenCalled();
  emit('touchstart', { touches: [finger] });
  emit('touchend', { changedTouches: [finger] });
  expect(handlers.onTap.mock.calls).toEqual([[10]]);
  dispose();
});

it('cancels a captured drag once on blur even if release arrives later at the screen edge', () => {
  const { handlers, dispose, pointer, blur } = mount();
  pointer('pointerdown', 110);
  pointer('pointermove', 80);
  blur();
  pointer('pointerup', 0);
  pointer('lostpointercapture', 0);
  expect(handlers.onCancel).toHaveBeenCalledOnce();
  expect(handlers.onDrag.mock.calls).toEqual([[10, -30, false, 15]]);
  expect(handlers.onLock.mock.calls).toEqual([[false]]);
  dispose();
});

it.each(['blur', 'second finger'])(
  'unlocks an active hold on %s and ignores late cancellation',
  (reason) => {
    const { handlers, dispose, emit, blur, ownerDocument } = mount();
    emit('touchstart', { touches: [finger] });
    vi.advanceTimersByTime(500);
    if (reason === 'blur') blur();
    else
      ownerDocument.dispatchEvent(
        Object.assign(new Event('touchstart'), { touches: [finger, { clientX: 0, clientY: 0 }] }),
      );
    expect(handlers.onLock.mock.calls).toEqual([[true], [false]]);
    emit('touchcancel', {});
    emit('touchend', { changedTouches: [finger] });
    expect(handlers.onCancel).toHaveBeenCalledOnce();
    expect(handlers.onDrag.mock.calls).toEqual([[10, 0, false, 15]]);
    dispose();
  },
);
