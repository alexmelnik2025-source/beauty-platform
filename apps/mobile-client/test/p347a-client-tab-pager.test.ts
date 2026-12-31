import { act, createElement, Fragment, useState, type ReactElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { ClientTabPager } from '../src/ClientTabPager';
import { TabBarLens } from '../src/TabBarLens';
import type { ClientTab } from '../src/TabBar';
import type { PagerProps } from '../src/usePagerDrag';

const { listen, read, settle } = vi.hoisted(() => ({
  listen: vi.fn(),
  read: vi.fn(),
  settle: vi.fn(),
}));
vi.mock('../src/ui', () => ({ colors: {} }));
vi.mock('../src/tabBarMotion', () => ({ settle }));
vi.mock('../src/PagerSurface', () => ({
  PagerSurface: (props: PagerProps) => {
    pager = props;
    return null;
  },
}));

type Track = {
  onLayout: (event: { nativeEvent: { layout: { width: number } } }) => void;
  children: [ReactNode, ReactElement<{ onPress: () => void }>[]];
};
let track: Track;
let pager: PagerProps;
vi.mock('react-native', () => ({
  AccessibilityInfo: { addEventListener: listen, isReduceMotionEnabled: read },
  Platform: { OS: 'ios' },
  PanResponder: { create: () => ({ panHandlers: {} }) },
  StyleSheet: { create: (styles: unknown) => styles },
  Animated: {
    Value: class {
      interpolate() {
        return 1;
      }
    },
    View: ({ children }: { children: ReactNode }) => children,
  },
  View: (props: Track & { accessibilityRole?: string }) => {
    if (props.accessibilityRole !== 'tablist') return props.children;
    track = props;
    return null;
  },
  Pressable: 'button',
  Text: 'span',
}));

const labels = { home: 'Home', market: 'Market', visits: 'My visits', profile: 'Profile' };
const tabs = (Object.keys(labels) as ClientTab[]).map((id) => ({ id, label: labels[id] }));
let root: ReturnType<typeof createRoot>;

async function mount() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as HTMLElement,
  );
  read.mockResolvedValue(false);
  const onSelect = vi.fn();
  function Navigation() {
    const [selected, select] = useState<ClientTab>('home');
    return createElement(
      Fragment,
      null,
      createElement(TabBarLens<ClientTab>, { tabs, selected, onSelect: select }),
      createElement(ClientTabPager, {
        selected,
        labels,
        children: labels,
        swipeEnabled: true,
        onSelect: (tab) => {
          onSelect(tab);
          select(tab);
        },
      }),
    );
  }
  await act(async () => root.render(createElement(Navigation)));
  act(() => track.onLayout({ nativeEvent: { layout: { width: 320 } } }));
  return onSelect;
}

afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function press(index: number) {
  track.children[1][index]!.props.onPress();
}

function expectSelection(index: number) {
  expect(pager.index).toBe(index);
  tabs.forEach(({ label }, i) => {
    const selected = i === index;
    expect(track.children[1][i]?.props).toMatchObject({
      accessibilityRole: 'tab',
      accessibilityLabel: label,
      accessibilityState: { selected },
      'aria-selected': selected,
    });
    expect(pager.children[i]?.props).toMatchObject({
      role: 'tabpanel',
      'aria-label': label,
      'aria-hidden': !selected,
      accessibilityElementsHidden: !selected,
      importantForAccessibility: selected ? 'auto' : 'no-hide-descendants',
      pointerEvents: selected ? 'auto' : 'none',
    });
  });
}

it('keeps the last rapid press accessible and accepts a quick pager round trip', async () => {
  const onSelect = await mount();
  expectSelection(0);
  act(() => {
    press(1);
    press(1);
    press(3);
    press(3);
  });
  expectSelection(3);
  act(() => {
    for (const index of [3, 2, 2, 3, 3]) pager.onSelect(index);
  });
  expect(onSelect.mock.calls).toEqual([['visits'], ['profile']]);
  expectSelection(3);
  act(() => pager.onSelect(1));
  expectSelection(1);
});

it('switches lens motion and page motion together as the system preference changes', async () => {
  await mount();
  expect(listen).toHaveBeenCalledTimes(2);
  function setReduced(value: boolean) {
    act(() => {
      for (const [event, notify] of listen.mock.calls) {
        expect(event).toBe('reduceMotionChanged');
        notify(value);
      }
    });
  }
  function checkMotion(index: number, reduced: boolean) {
    settle.mockClear();
    act(() => press(index));
    expect(pager.reduced).toBe(reduced);
    expect(settle).toHaveBeenCalledWith(expect.anything(), expect.anything(), index * 80, !reduced);
    expectSelection(index);
  }
  checkMotion(1, false);
  setReduced(true);
  checkMotion(2, true);
  setReduced(false);
  checkMotion(0, false);
});
