import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { GestureResponderEvent, LayoutChangeEvent } from 'react-native';
import { ClientTabPager } from '../src/ClientTabPager';
import { PagerSurface as WebSurface } from '../src/PagerSurface';
import { PagerSurface as NativeSurface } from '../src/PagerSurface.native';
import { TabBar, type ClientTab } from '../src/TabBar';
import { pl } from '../src/locales/pl';
import { usePagerDrag, type PagerProps } from '../src/usePagerDrag';

type TabButton = {
  accessibilityLabel: string;
  'aria-selected': boolean;
  onPress(): void;
};
const mockButtons = new Map<string, TabButton>();
jest.mock('react-native', () => ({
  View: ({ children }: { children: ReactNode }) => children,
  Text: 'span',
  Pressable: (props: TabButton) => {
    mockButtons.set(props.accessibilityLabel, props);
    return null;
  },
  StyleSheet: { create: (styles: unknown) => styles },
  Animated: { View: 'div', Value: jest.fn() },
  PanResponder: { create: () => ({ panHandlers: {} }) },
  Platform: { OS: 'ios', select: (options: { default: unknown }) => options.default },
}));
jest.mock('react-native-pager-view', () => 'PagerView');

const labels = { home: 'Główna', market: 'Market', visits: 'Wizyty', profile: 'Profil' };
const children = { home: 'home', market: 'market', visits: 'visits', profile: 'profile' };
const destinations = ['home', 'market', 'visits', 'profile'] as const;

// Run the component or hook with React's server renderer and inspect the
// responder props before they reach a platform host view.
function renderResult<T>(render: () => T): T {
  let result!: T;
  renderToStaticMarkup(
    createElement(function Probe() {
      result = render();
      return null;
    }),
  );
  return result;
}

function pager(selected: ClientTab, onSelect: (tab: ClientTab) => void): PagerProps {
  return renderResult(() =>
    ClientTabPager({ selected, onSelect, swipeEnabled: true, labels, children }),
  ).props;
}

function touch(x: number, y = 100): GestureResponderEvent {
  return {
    target: 1,
    nativeEvent: { pageX: x, pageY: y, touches: [{}] },
  } as unknown as GestureResponderEvent;
}

function move(drag: ReturnType<typeof usePagerDrag>, dx: number, dy = 0) {
  drag.onLayout({ nativeEvent: { layout: { width: 390 } } } as LayoutChangeEvent);
  drag.onStartShouldSetResponderCapture(touch(195));
  const end = touch(195 + dx, 100 + dy);
  const captured = drag.onMoveShouldSetResponderCapture(end);
  if (captured) drag.onResponderMove(end);
  return { end, captured };
}

function menu(selected: ClientTab, onSelect: (tab: ClientTab) => void) {
  mockButtons.clear();
  renderToStaticMarkup(createElement(TabBar, { t: pl, selected, onSelect }));
  return [...mockButtons.values()]
    .filter((button) => button['aria-selected'])
    .map((button) => button.accessibilityLabel);
}

it.each([
  ['home', 'market', -150],
  ['market', 'visits', -150],
  ['visits', 'profile', -150],
  ['profile', 'visits', 150],
  ['visits', 'market', 150],
  ['market', 'home', 150],
] satisfies [ClientTab, ClientTab, number][])(
  'selects %s → %s on release and by menu press',
  (from, to, dx) => {
    let selected: ClientTab = from;
    const select = jest.fn((tab: ClientTab) => {
      selected = tab;
    });
    const props = pager(from, select);
    expect(
      props.children.map((panel) => (panel.props as { 'aria-label': string })['aria-label']),
    ).toEqual(destinations.map((tab) => labels[tab]));
    const drag = renderResult(() => usePagerDrag(props));
    const { captured, end } = move(drag, dx);
    expect(captured).toBe(true);
    expect(select).not.toHaveBeenCalled();
    expect(menu(selected, select)).toEqual([labels[from]]);
    drag.onResponderRelease(end);
    expect(select.mock.calls).toEqual([[to]]);
    expect(menu(selected, select)).toEqual([labels[to]]);
    selected = from;
    menu(from, select);
    mockButtons.get(labels[to])!.onPress();
    expect(select.mock.calls).toEqual([[to], [to]]);
    expect(menu(selected, select)).toEqual([labels[to]]);
  },
);

it.each([
  ['home', 150, 0, true],
  ['profile', -150, 0, true],
  ['market', 8, 150, true],
  ['market', -150, 0, false],
] satisfies [ClientTab, number, number, boolean][])(
  'declines drag from %s by (%i, %i) when enabled=%s',
  (tab, dx, dy, enabled) => {
    const select = jest.fn();
    const props = { ...pager(tab, select), enabled };
    const drag = renderResult(() => usePagerDrag(props));
    expect(move(drag, dx, dy).captured).toBe(false);
    expect(select).not.toHaveBeenCalled();
  },
);

it.each([true, false])(
  'previews and settles a short drag according to reduced motion (%s)',
  (reduced) => {
    const translate = jest.fn();
    const select = jest.fn();
    const props = { ...pager('market', select), reduced };
    const drag = renderResult(() => usePagerDrag(props, translate));
    const { captured, end } = move(drag, -30);
    expect(captured).toBe(true);
    expect(translate.mock.calls).toEqual(reduced ? [] : [[-30, false]]);
    drag.onResponderRelease(end);
    expect(translate).toHaveBeenLastCalledWith(0, !reduced);
    expect(select).not.toHaveBeenCalled();
  },
);

it('uses release-only gestures instead of native scrolling with reduced motion', () => {
  const select = jest.fn();
  const props = { ...pager('market', select), reduced: true };
  const surface = renderResult(() => NativeSurface(props));
  expect(surface.props.children.props.scrollEnabled).toBe(false);
  const { end, captured } = move(surface.props, -150);
  expect(captured).toBe(true);
  expect(select).not.toHaveBeenCalled();
  surface.props.onResponderRelease(end);
  expect(select.mock.calls).toEqual([['visits']]);
});

it('accepts a native page selection only for a user drag', () => {
  const select = jest.fn();
  const props = { ...pager('market', select), reduced: false };
  const view = renderResult(() => NativeSurface(props)).props.children.props;
  expect(view.scrollEnabled).toBe(true);
  const next = { nativeEvent: { position: 2 } };
  view.onPageSelected(next);
  view.onPageScrollStateChanged({ nativeEvent: { pageScrollState: 'dragging' } });
  expect(select).not.toHaveBeenCalled();
  view.onPageSelected(next);
  view.onPageSelected(next);
  expect(select.mock.calls).toEqual([['visits']]);
});

it.each([false, true])(
  'moves the web track only when motion is allowed (reduced=%s)',
  (reduced) => {
    const select = jest.fn();
    const props = { ...pager('market', select), reduced };
    withWebPages((pages) => {
      const surface = renderResult(() => WebSurface(props));
      const track = { style: { transform: '', transition: '' }, appendChild: jest.fn() };
      surface.props.children.props.ref.current = track;
      const { end, captured } = move(surface.props, -150);
      expect(captured).toBe(true);
      expect(select).not.toHaveBeenCalled();
      if (reduced) {
        expect(track.style.transform).toBe('');
        expect(track.appendChild).not.toHaveBeenCalled();
      } else {
        expect(track.style.transform).toContain('-150px');
        expect(track.style.transition).toBe('none');
        expect(track.appendChild.mock.calls).toEqual([[pages[2]!]]);
      }
      surface.props.onResponderRelease(end);
      expect(select.mock.calls).toEqual([['visits']]);
    });
  },
);

it.each([
  { enabled: false, reduced: false },
  { enabled: true, reduced: true },
])(
  'restores the active panel if a native swipe finishes after scrolling stops ($enabled, $reduced)',
  (mode) => {
    const select = jest.fn();
    const pagerProps = pager('market', select);
    const view = renderResult(() => NativeSurface({ ...pagerProps, ...mode })).props.children.props;
    const setPageWithoutAnimation = jest.fn();
    view.ref.current = { setPageWithoutAnimation };
    view.onPageSelected({ nativeEvent: { position: 2 } });
    view.onPageSelected({ nativeEvent: { position: 1 } });
    expect(select).not.toHaveBeenCalled();
    expect(setPageWithoutAnimation.mock.calls).toEqual([[1]]);
  },
);

it('removes the web preview when the finger returns to the start before release', () => {
  const select = jest.fn();
  const props = { ...pager('market', select), reduced: false };
  withWebPages((pages) => {
    const surface = renderResult(() => WebSurface(props));
    const track = { style: { transform: '', transition: '' }, appendChild: jest.fn() };
    surface.props.children.props.ref.current = track;
    move(surface.props, -100);
    const preview = pages[2]!;
    expect(track.appendChild).toHaveBeenCalledWith(preview);
    surface.props.onResponderMove(touch(195));
    surface.props.onResponderRelease(touch(195));
    expect(select).not.toHaveBeenCalled();
    expect(preview.remove).toHaveBeenCalled();
  });
});

function withWebPages(check: (pages: { remove: ReturnType<typeof jest.fn> }[]) => void) {
  const pages = Array.from(destinations, () => ({ nodeType: 1, style: {}, remove: jest.fn() }));
  let next = 0;
  const original = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { createElement: () => pages[next++] },
  });
  try {
    check(pages);
  } finally {
    if (original) Object.defineProperty(globalThis, 'document', original);
    else Reflect.deleteProperty(globalThis, 'document');
  }
}
