import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { BusinessTabPager, type MainTab } from '../src/BusinessTabPager';
import { PagerSurface as NativeSurface } from '../src/PagerSurface.native';
import type { PagerProps, usePagerDrag } from '../src/usePagerDrag';

type Drag = ReturnType<typeof usePagerDrag>;
let drag: Drag;
function MockView(props: Drag & { children: ReactNode; role?: string }) {
  if (props.role === 'tabpanel') return null;
  drag = props;
  return props.children;
}
const readMotion = jest.fn<() => Promise<boolean>>();
let changeMotion: (value: boolean) => void;
jest.mock('react-native', () => ({
  View: MockView,
  Platform: { OS: 'web' },
  AccessibilityInfo: {
    isReduceMotionEnabled: () => readMotion(),
    addEventListener: (_: string, handler: typeof changeMotion) => {
      changeMotion = handler;
      return { remove() {} };
    },
  },
}));
jest.mock('react-native-pager-view', () => 'PagerView');

const { renderToStaticMarkup } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
const select = jest.fn<(tab: MainTab) => void>();
function props(selected: MainTab) {
  return {
    tabs: [
      { id: 'calendar' as const, label: 'Calendar' },
      { id: 'more' as const, label: 'More' },
    ],
    selected,
    enabled: true,
    onSelect: select,
    children: { calendar: null, clients: null, shop: null, more: null },
  };
}
beforeEach(() => {
  select.mockClear();
});

it('accepts a fast native return swipe before React commits the first selection', () => {
  renderToStaticMarkup(
    createElement(function Probe() {
      const surface: PagerProps = BusinessTabPager(props('calendar')).props;
      const pager = NativeSurface({ ...surface, reduced: false }).props.children.props;
      function swipe(...positions: number[]) {
        pager.onPageScrollStateChanged({ nativeEvent: { pageScrollState: 'dragging' } });
        for (const position of positions) pager.onPageSelected({ nativeEvent: { position } });
      }
      swipe(-1, 0, 1, 1);
      swipe(2, 1, 0, 0);
      return null;
    }),
  );
  expect(select.mock.calls).toEqual([['more'], ['calendar']]);
});

// The panel contents are mocked. React mounts the real web track and its portals.
class Div {
  nodeType = 1;
  tagName = 'DIV';
  ownerDocument = document;
  style: Record<string, string> = {};
  children: Div[] = [];
  parentElement: Div | null = null;
  inert = false;
  addEventListener() {}
  appendChild(child: Div) {
    this.children.push(child);
    child.parentElement = this;
  }
  removeChild(child: Div) {
    this.children.splice(this.children.indexOf(child), 1);
    child.parentElement = null;
  }
  remove() {
    this.parentElement?.removeChild(this);
  }
}
const { createRoot } = jest.requireActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot> | undefined;
function mount(selected: MainTab) {
  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true,
    window: { HTMLIFrameElement: class {} },
    document: {
      documentElement: { style: {} },
      createElement: () => new Div(),
      addEventListener() {},
    },
  });
  const container = new Div();
  root = createRoot(container);
  act(() => root!.render(createElement(BusinessTabPager, props(selected))));
  drag.onLayout({ nativeEvent: { layout: { width: 320 } } } as Parameters<Drag['onLayout']>[0]);
  return container.children[0]!;
}
afterEach(() => {
  if (!root) return;
  act(() => root!.unmount());
  root = undefined;
  for (const key of ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'])
    Reflect.deleteProperty(globalThis, key);
});
function touch(pageX: number) {
  const target = { contains: () => true };
  return {
    target,
    currentTarget: target,
    nativeEvent: { pageX, pageY: 40, touches: [{}] },
  } as unknown as Parameters<Drag['onResponderMove']>[0];
}
function start(dx: number) {
  drag.onStartShouldSetResponderCapture(touch(160));
  return drag.onMoveShouldSetResponderCapture(touch(160 + dx));
}

it.each<[MainTab, number, MainTab]>([
  ['calendar', -1, 'more'],
  ['more', 1, 'calendar'],
])(
  'respects the %s boundary and a quick release at 320px when motion lookup fails',
  async (selected, direction, next) => {
    readMotion.mockRejectedValueOnce(new Error('unavailable'));
    const track = mount(selected);
    await act(async () => {});
    expect(start(-direction * 120)).toBe(false);
    expect(start(direction * 70)).toBe(true);
    drag.onResponderMove(touch(160 + direction * 70));
    expect(track.children).toHaveLength(1);
    drag.onResponderRelease(touch(160 + direction * 70));
    expect(select).not.toHaveBeenCalled();
    expect(start(direction * 10)).toBe(true);
    drag.onResponderRelease(touch(160 + direction * 71));
    expect(select.mock.calls).toEqual([[next]]);
  },
);

it('cancels the web preview when motion is reduced and ignores a late initial reading', async () => {
  let resolve!: (value: boolean) => void;
  readMotion.mockReturnValueOnce(
    new Promise<boolean>((done) => {
      resolve = done;
    }),
  );
  const track = mount('calendar');
  act(() => changeMotion(false));
  expect(start(-100)).toBe(true);
  drag.onResponderMove(touch(60));
  expect(track.children.map((page) => page.inert)).toEqual([false, true]);
  act(() => changeMotion(true));
  drag.onResponderRelease(touch(60));
  expect(select).not.toHaveBeenCalled();
  await act(async () => {
    resolve(false);
  });
  expect(start(-100)).toBe(true);
  drag.onResponderMove(touch(60));
  expect(track.style.transition).toBe('none');
  expect(track.children).toHaveLength(1);
  drag.onResponderRelease(touch(60));
  expect(select.mock.calls).toEqual([['more']]);
});
