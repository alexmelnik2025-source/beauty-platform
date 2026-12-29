import { expect, it, vi } from 'vitest';
import type { CalendarViewport } from '../src/CalendarGrid';
import { useColumnHeaders } from '../src/CalendarColumnHeader';

vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useRef: (current: unknown) => ({ current }),
  useState: (init: () => unknown) => [init()],
}));
vi.mock('react-native', () => ({
  Animated: {
    Value: class {
      setValue = vi.fn();
    },
  },
}));
vi.mock('../src/ui', () => ({ colors: {}, Pressable: 'Pressable' }));

function setup() {
  const content = {};
  const viewport = { current: { getInnerViewRef: () => content } } as CalendarViewport;
  const headers = useColumnHeaders(viewport);
  const pending: ((x: number, y: number, width: number, height: number) => void)[] = [];
  headers.group.current = {
    measureLayout: (_content, done) => {
      pending.push(done);
    },
  } as NonNullable<typeof headers.group.current>;
  function scroll(y: number) {
    headers.onScroll({ nativeEvent: { contentOffset: { x: 0, y } } } as Parameters<
      typeof headers.onScroll
    >[0]);
  }
  return { ...headers, pending, scroll };
}

it('keeps the scroll position when a jump to an hour precedes the first header measurement', () => {
  const { scroll, measure, pending, offset } = setup();
  scroll(300);
  measure();
  pending[0]!(0, 120, 320, 44);
  expect(offset.setValue).toHaveBeenLastCalledWith(180);
});

it('ignores a late measurement after the header has moved on the same day', () => {
  const { scroll, measure, pending, offset } = setup();
  measure();
  scroll(300);
  measure();
  pending[1]!(0, 160, 320, 44);
  pending[0]!(0, 120, 320, 44);
  expect(offset.setValue).toHaveBeenLastCalledWith(140);
  scroll(350);
  expect(offset.setValue).toHaveBeenLastCalledWith(190);
});
