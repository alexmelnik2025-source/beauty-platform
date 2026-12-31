import {
  act,
  createElement,
  useImperativeHandle,
  type ReactElement,
  type ReactPortal,
  type Ref,
} from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { GestureResponderEvent, LayoutChangeEvent } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientTabPager } from '../src/ClientTabPager';
import { TabBar, type ClientTab } from '../src/TabBar';
import { nearestTab } from '../src/tabBarMotion';
import { pl } from '../src/locales/pl';
import type { usePagerDrag } from '../src/usePagerDrag';

type Surface = ReturnType<typeof usePagerDrag> & {
  children: ReactElement<{ ref: Ref<HTMLDivElement>; children: ReactPortal[] }>;
};
let surface: Surface;
let track: HTMLDivElement;
let root: Root;
const onSelect = vi.fn<(tab: ClientTab) => void>();
const readMotion = vi.fn<() => Promise<boolean>>();
const labels = { home: 'Główna', market: 'Market', visits: 'Wizyty', profile: 'Profil' };

vi.mock('../src/TabBarLens', () => ({ TabBarLens: 'Lens' }));
vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  AccessibilityInfo: { isReduceMotionEnabled: () => readMotion(), addEventListener: vi.fn() },
  View(props: Surface) {
    surface = props;
    useImperativeHandle(props.children.props.ref, () => track, []);
    return null;
  },
}));

beforeEach(() => {
  onSelect.mockClear();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
    documentElement: { style: {} },
    createElement: () => ({ nodeType: 1, style: {}, remove: vi.fn() }),
  });
  vi.stubGlobal('document', ownerDocument);
  track = { style: {}, appendChild: vi.fn() } as unknown as HTMLDivElement;
  root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as HTMLElement,
  );
});

afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

async function render(selected: ClientTab) {
  await act(async () =>
    root.render(
      createElement(ClientTabPager, {
        selected,
        labels,
        onSelect,
        swipeEnabled: true,
        children: labels,
      }),
    ),
  );
}

function layout(width: number) {
  surface.onLayout({ nativeEvent: { layout: { width } } } as LayoutChangeEvent);
}

function swipe(distance: number) {
  const touch = (pageX: number) =>
    ({
      target: 1,
      nativeEvent: { pageX, pageY: 40, touches: [{}] },
    }) as unknown as GestureResponderEvent;
  surface.onStartShouldSetResponderCapture(touch(160));
  const end = touch(160 - distance);
  expect(surface.onMoveShouldSetResponderCapture(end)).toBe(true);
  surface.onResponderMove(end);
  return end;
}

it.each([true, false])(
  'discards a swipe spanning two widths and accepts a retry (reduced=%s)',
  async (reduced) => {
    readMotion.mockResolvedValue(reduced);
    await render('market');
    layout(390);
    // 71 px is below the old threshold (72) but above the new one (70.4).
    const stale = swipe(71);
    layout(320);
    surface.onResponderRelease(stale);
    expect(onSelect).not.toHaveBeenCalled();
    expect(track.style.transform).toContain('-100% + 0px');
    const retry = swipe(71);
    layout(320);
    surface.onResponderRelease(retry);
    expect(onSelect.mock.calls).toEqual([['visits']]);
  },
);

it.each([true, false])(
  'keeps rapid swipes aligned with remeasured bottom tabs (reduced=%s)',
  async (reduced) => {
    readMotion.mockResolvedValue(reduced);
    await render('home');
    layout(390);
    surface.onResponderRelease(swipe(100));
    await render(onSelect.mock.lastCall![0]);
    layout(320);
    const end = swipe(90);
    expect(track.style.transform).toContain(reduced ? '-100% + 0px' : '-100% + -90px');
    surface.onResponderRelease(end);
    surface.onResponderRelease(end);
    const selected = onSelect.mock.lastCall![0];
    await render(selected);
    expect(onSelect.mock.calls).toEqual([['market'], ['visits']]);
    expect(track.style.transform).toContain('-200% + 0px');
    expect(track.style.transition).toBe(reduced ? 'none' : 'transform 180ms ease-out');

    const menu = TabBar({ t: pl, selected, onSelect }).props;
    // Unequal label measurements after text enlargement in a 320 px viewport.
    const widths = [64, 82, 72, 60];
    const target = nearestTab(64 + 82 + 36, widths);
    expect(menu.tabs[target]).toEqual({ id: menu.selected, label: labels.visits });
    const panels = surface.children.props.children.map(
      (portal) =>
        (portal.children as ReactElement<{ 'aria-hidden': boolean; 'aria-label': string }>).props,
    );
    expect(
      panels.filter((panel) => !panel['aria-hidden']).map((panel) => panel['aria-label']),
    ).toEqual([menu.tabs[target].label]);
  },
);
