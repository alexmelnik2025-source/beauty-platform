import { expect, it, jest } from '@jest/globals';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { GestureResponderEvent, LayoutChangeEvent } from 'react-native';
import { ClientTabPager } from '../src/ClientTabPager';
import { PagerSurface as NativeSurface } from '../src/PagerSurface.native';
import { PagerSurface as WebSurface } from '../src/PagerSurface';
import type { PagerProps, usePagerDrag } from '../src/usePagerDrag';

jest.mock('react-native', () => ({ View: 'div', Platform: { OS: 'ios' } }));
jest.mock('react-native-pager-view', () => 'PagerView');

function render<T>(read: () => T) {
  let result!: T;
  renderToStaticMarkup(
    createElement(function Probe() {
      result = read();
      return null;
    }),
  );
  return result;
}

const labels = { home: 'Home', market: 'Market', visits: 'Visits', profile: 'Profile' };
function setup(selected: keyof typeof labels, reduced: boolean) {
  const onSelect = jest.fn();
  const props: PagerProps = render(() =>
    ClientTabPager({ selected, labels, children: labels, swipeEnabled: true, onSelect }),
  ).props;
  return { props: { ...props, reduced }, onSelect };
}

function touch(pageX: number) {
  return {
    target: 1,
    nativeEvent: { pageX, pageY: 40, touches: [{}] },
  } as unknown as GestureResponderEvent;
}

function layout(width: number) {
  return { nativeEvent: { layout: { width } } } as LayoutChangeEvent;
}

type Drag = ReturnType<typeof usePagerDrag>;
function start(drag: Drag, dx: number) {
  drag.onLayout(layout(320));
  drag.onStartShouldSetResponderCapture(touch(160));
  return drag.onMoveShouldSetResponderCapture(touch(160 + dx));
}

it.each([
  ['home', 80],
  ['profile', -80],
] satisfies [keyof typeof labels, number][])(
  'rejects outward motion at %s and accepts the next quick inward swipe',
  (tab, dx) => {
    const { props, onSelect } = setup(tab, true);
    const surface = render(() => NativeSurface(props));
    const drag: Drag = surface.props;
    expect(surface.props.children.props.scrollEnabled).toBe(false);
    expect(start(drag, dx)).toBe(false);
    expect(start(drag, -dx)).toBe(true);
    expect(onSelect).not.toHaveBeenCalled();
    drag.onResponderRelease(touch(160 - dx));
    drag.onResponderRelease(touch(160 - dx));
    expect(onSelect.mock.calls).toEqual([[tab === 'home' ? 'market' : 'visits']]);
  },
);

it('ignores a missing native page without consuming the pending swipe', () => {
  const { props, onSelect } = setup('market', false);
  const pager = render(() => NativeSurface(props)).props.children.props;
  pager.onPageScrollStateChanged({ nativeEvent: { pageScrollState: 'dragging' } });
  for (const position of [-1, 4, 2, 2]) pager.onPageSelected({ nativeEvent: { position } });
  expect(onSelect.mock.calls).toEqual([['visits']]);
});

function web(reduced: boolean) {
  const { props, onSelect } = setup('market', reduced);
  const original = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      createElement: () => ({ nodeType: 1, style: {}, remove: jest.fn() }),
    },
  });
  try {
    const surface = render(() => WebSurface(props));
    const track = { style: { transform: '', transition: '' }, appendChild: jest.fn() };
    surface.props.children.props.ref.current = track;
    return { drag: surface.props as Drag, track, onSelect };
  } finally {
    if (original) Object.defineProperty(globalThis, 'document', original);
    else Reflect.deleteProperty(globalThis, 'document');
  }
}

it.each([true, false])('uses the release distance at 320px (reduced=%s)', (reduced) => {
  const { drag, track, onSelect } = web(reduced);
  for (const dx of [70, 71]) {
    expect(start(drag, -12)).toBe(true);
    drag.onResponderMove(touch(148));
    expect(onSelect).not.toHaveBeenCalled();
    drag.onResponderRelease(touch(160 - dx));
  }
  expect(onSelect.mock.calls).toEqual([['visits']]);
  if (reduced) {
    expect(track.appendChild).not.toHaveBeenCalled();
    expect(track.style.transition).toBe('none');
  } else expect(track.style.transform).toContain('-12px');
});

it('does not turn a short drag into a selection when the viewport shrinks', () => {
  const { drag, track, onSelect } = web(false);
  drag.onLayout(layout(390));
  drag.onStartShouldSetResponderCapture(touch(160));
  expect(drag.onMoveShouldSetResponderCapture(touch(89))).toBe(true);
  drag.onResponderMove(touch(89));
  drag.onLayout(layout(320));
  drag.onResponderRelease(touch(89));
  expect(onSelect).not.toHaveBeenCalled();
  expect(track.style.transform).toContain('+ 0px');
  expect(start(drag, -71)).toBe(true);
  drag.onLayout(layout(320));
  drag.onResponderRelease(touch(89));
  expect(onSelect.mock.calls).toEqual([['visits']]);
});
