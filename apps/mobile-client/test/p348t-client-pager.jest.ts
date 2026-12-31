import { expect, it, jest } from '@jest/globals';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { GestureResponderEvent, LayoutChangeEvent } from 'react-native';
import { PagerSurface } from '../src/PagerSurface.native';
import type { usePagerDrag } from '../src/usePagerDrag';

jest.mock('react-native', () => ({ View: 'div', Platform: { OS: 'android' } }));
jest.mock('react-native-pager-view', () => 'PagerView');

function mount(index: number, reduced: boolean) {
  const onSelect = jest.fn();
  let surface!: ReturnType<typeof PagerSurface>;
  renderToStaticMarkup(
    createElement(function Probe() {
      surface = PagerSurface({
        index,
        enabled: true,
        reduced,
        onSelect,
        children: [0, 1, 2].map((key) => createElement('div', { key })),
      });
      return null;
    }),
  );
  return {
    drag: surface.props as ReturnType<typeof usePagerDrag>,
    pager: surface.props.children.props,
    onSelect,
  };
}

function touch(pageX: number) {
  return {
    target: 1,
    nativeEvent: { pageX, pageY: 40, touches: [{}] },
  } as unknown as GestureResponderEvent;
}

it.each([
  { index: 0, inward: -1 },
  { index: 2, inward: 1 },
])(
  'requires a fresh inward gesture after crossing the edge at page $index (320px)',
  ({ index, inward }) => {
    const { drag, pager, onSelect } = mount(index, true);
    expect(pager.scrollEnabled).toBe(false);
    drag.onLayout({ nativeEvent: { layout: { width: 320 } } } as LayoutChangeEvent);
    const start = () => drag.onStartShouldSetResponderCapture(touch(160));
    const move = (dx: number) => drag.onMoveShouldSetResponderCapture(touch(160 + inward * dx));
    const release = (dx: number) => drag.onResponderRelease(touch(160 + inward * dx));

    start();
    expect(move(-20)).toBe(false);
    expect(move(100)).toBe(false);
    release(100);
    start();
    expect(move(20)).toBe(true);
    release(-100);
    start();
    expect(move(20)).toBe(true);
    release(70);
    expect(onSelect).not.toHaveBeenCalled();

    start();
    expect(move(20)).toBe(true);
    release(71);
    release(71);
    expect(onSelect.mock.calls).toEqual([[index - inward]]);
  },
);

it.each([0, 2])('settling back at edge %i consumes the native drag', (index) => {
  const { pager, onSelect } = mount(index, false);
  expect(pager.overScrollMode).toBe('never');
  const begin = () =>
    pager.onPageScrollStateChanged({ nativeEvent: { pageScrollState: 'dragging' } });
  const select = (position: number) => pager.onPageSelected({ nativeEvent: { position } });
  begin();
  select(index === 0 ? -1 : 3);
  select(index);
  select(1);
  expect(onSelect).not.toHaveBeenCalled();
  begin();
  select(1);
  expect(onSelect.mock.calls).toEqual([[1]]);
});
