import type { ScrollViewInstance, ViewInstance } from 'react-native';
import { expect, it, vi } from 'vitest';
import { revealGroup } from '../src/KeyboardSafe';

vi.mock('react-native', () => ({}));

// Model a 320 px form at 200% text size after layout. Wrapped instructions
// precede the input, then an inline error and a two-line submit button.
function form() {
  let offset = 0;
  let viewportBottom = 600;
  const rect = (top: number, bottom: number) => ({
    width: 320,
    top: top - offset,
    bottom: bottom - offset,
  });
  const field = { getBoundingClientRect: () => rect(220, 284) } as ViewInstance;
  const group = {
    contains: (node: unknown) => node === field,
    getBoundingClientRect: () => rect(100, 404),
  } as unknown as ViewInstance;
  const scrollTo = vi.fn(({ y }: { y: number }) => {
    offset = y;
  });
  const scroll = {
    get scrollTop() {
      return offset;
    },
    getBoundingClientRect: () => ({ top: 40, bottom: viewportBottom }),
    scrollTo,
  } as unknown as ScrollViewInstance;
  return {
    scrollTo,
    reveal(keyboardTop: number, bottom = 600) {
      viewportBottom = bottom;
      revealGroup(group, scroll, keyboardTop, field);
    },
    input: field.getBoundingClientRect,
    button: () => rect(324, 404),
    group: group.getBoundingClientRect,
  };
}

it.each([
  ['keyboard', 240, 600],
  ['fixed footer', Infinity, 240],
] as const)(
  'keeps the input and action together above the %s after rotation',
  (_, keyboard, bottom) => {
    const page = form();
    page.reveal(440);
    expect(page.scrollTo).not.toHaveBeenCalled();

    page.reveal(keyboard, bottom);
    expect(page.input().top).toBeGreaterThanOrEqual(48);
    expect(page.button().bottom).toBeLessThanOrEqual(232);
    page.reveal(keyboard, bottom);
    expect(page.scrollTo).toHaveBeenCalledTimes(1);

    page.reveal(440);
    expect(page.group().top).toBeGreaterThanOrEqual(48);
    expect(page.button().bottom).toBeLessThanOrEqual(432);
  },
);

it('prioritizes the entire input if the action no longer fits with it', () => {
  const page = form();
  page.reveal(180);
  expect(page.input().top).toBeGreaterThanOrEqual(48);
  expect(page.input().bottom).toBeLessThanOrEqual(172);
});
