import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { CalendarGesture } from '../src/CalendarGesture.web';

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof React>()),
  useRef: (current: unknown) => ({ current }),
  useEffect: vi.fn(),
}));
afterEach(() => {
  vi.unstubAllGlobals();
});

it.each(['Enter', ' '])('activates the midnight slot once per press of %j', (key) => {
  vi.stubGlobal('React', React);
  const onTap = vi.fn();
  const slot = CalendarGesture({
    label: '00:00',
    children: null,
    onTap,
    onDrag: vi.fn(),
    onLock: vi.fn(),
    onCancel: vi.fn(),
  });
  expect(slot.props['aria-label']).toBe('00:00');
  const preventDefault = vi.fn();
  for (const repeat of [false, true, true, false])
    slot.props.onKeyDown({ key, repeat, preventDefault });
  expect(preventDefault).toHaveBeenCalledTimes(4);
  expect(onTap.mock.calls).toEqual([[0], [0]]);
});
