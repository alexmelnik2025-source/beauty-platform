import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { GestureResponderEvent, LayoutChangeEvent } from 'react-native';
import { expect, it, vi } from 'vitest';
import { usePagerDrag } from '../src/usePagerDrag';

vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));

function touch(pageX: number, count = 1) {
  return {
    target: 1,
    nativeEvent: { pageX, pageY: 100, touches: Array.from({ length: count }, () => ({})) },
  } as unknown as GestureResponderEvent;
}

function layout(width: number) {
  return { nativeEvent: { layout: { width } } } as LayoutChangeEvent;
}

function startDrag(reduced = false) {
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
  drag.onLayout(layout(390));
  drag.onStartShouldSetResponderCapture(touch(200));
  expect(drag.onMoveShouldSetResponderCapture(touch(170))).toBe(true);
  drag.onResponderMove(touch(170));
  return { drag, onSelect, translate };
}

it.each([false, true])(
  'cancels a second touch even without another move (reduced=%s)',
  (reduced) => {
    const { drag, onSelect, translate } = startDrag(reduced);
    drag.onResponderStart(touch(50, 2));
    drag.onResponderRelease(touch(50, 0));
    expect(onSelect).not.toHaveBeenCalled();
    if (!reduced)
      expect(translate.mock.calls).toEqual([
        [-30, false],
        [0, true],
      ]);
  },
);

it('does not commit a short swipe when the pager collapses before release', () => {
  const { drag, onSelect, translate } = startDrag();
  drag.onLayout(layout(0));
  drag.onResponderRelease(touch(170, 0));
  expect(onSelect).not.toHaveBeenCalled();
  expect(translate).toHaveBeenLastCalledWith(0, true);
});
