import { createElement, type ReactNode } from 'react';
import type { GestureResponderEvent, LayoutChangeEvent } from 'react-native';
import { expect, it, vi } from 'vitest';
import { usePagerDrag } from '../src/usePagerDrag';

vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

function touch(pageX: number, count = 1) {
  const target = { contains: () => true };
  return {
    target,
    currentTarget: target,
    nativeEvent: { pageX, pageY: 40, touches: Array.from({ length: count }, () => ({})) },
  } as unknown as GestureResponderEvent;
}

function pager(reduced: boolean) {
  const onSelect = vi.fn();
  const translate = vi.fn();
  let drag!: ReturnType<typeof usePagerDrag>;
  renderToStaticMarkup(
    createElement(function Probe() {
      drag = usePagerDrag(
        {
          index: 0,
          enabled: true,
          reduced,
          onSelect,
          children: [createElement('div'), createElement('div')],
        },
        translate,
      );
      return null;
    }),
  );
  drag.onLayout({ nativeEvent: { layout: { width: 320 } } } as LayoutChangeEvent);
  function swipe() {
    drag.onStartShouldSetResponderCapture(touch(200));
    expect(drag.onMoveShouldSetResponderCapture(touch(90))).toBe(true);
    drag.onResponderMove(touch(90));
  }
  return { drag, swipe, onSelect, translate };
}

it.each([false, true])(
  'cancels a captured swipe when a second finger taps without moving (reduced = %s)',
  (reduced) => {
    const { drag, swipe, onSelect, translate } = pager(reduced);
    swipe();
    drag.onResponderStart(touch(150, 2));
    drag.onResponderRelease(touch(90, 0));
    expect(onSelect).not.toHaveBeenCalled();
    if (!reduced) expect(translate).toHaveBeenLastCalledWith(0, true);
    swipe();
    drag.onResponderRelease(touch(90, 0));
    expect(onSelect.mock.calls).toEqual([[1]]);
  },
);

it('ignores a late release after termination instead of restarting the return animation', () => {
  const { drag, swipe, onSelect, translate } = pager(false);
  swipe();
  drag.onResponderTerminate();
  expect(translate).toHaveBeenLastCalledWith(0, true);
  translate.mockClear();
  drag.onResponderRelease(touch(90, 0));
  expect(translate).not.toHaveBeenCalled();
  expect(onSelect).not.toHaveBeenCalled();
});
