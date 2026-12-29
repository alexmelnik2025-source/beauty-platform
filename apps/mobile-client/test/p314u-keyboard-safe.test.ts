import type { ScrollViewInstance, ViewInstance } from 'react-native';
import { expect, it, vi } from 'vitest';
import { revealGroup } from '../src/KeyboardSafe';

vi.mock('react-native', () => ({}));

function reveal(focusedHere: boolean, fieldTop: number) {
  const field = { getBoundingClientRect: () => ({ top: fieldTop, bottom: fieldTop + 48 }) };
  const group = {
    contains: (node: unknown) => focusedHere && node === field,
    getBoundingClientRect: () => ({ top: 100, bottom: 500 }),
  } as unknown as ViewInstance;
  const scrollTo = vi.fn();
  const scroll = {
    scrollTop: 0,
    getBoundingClientRect: () => ({ top: 60, bottom: 600 }),
    scrollTo,
  } as unknown as ScrollViewInstance;
  revealGroup(group, scroll, 260, field as ViewInstance);
  return scrollTo;
}

it('keeps the code input above the keyboard when its wrapped instructions fill the viewport', () => {
  // The visible range with margins is 68..252. The field ends at 368.
  expect(reveal(true, 320)).toHaveBeenCalledWith({ y: 116, animated: false });
});

it('still shows the start of a tall group if the input fits or focus moved elsewhere', () => {
  expect(reveal(true, 110)).toHaveBeenCalledWith({ y: 32, animated: false });
  expect(reveal(false, 320)).toHaveBeenCalledWith({ y: 32, animated: false });
});
