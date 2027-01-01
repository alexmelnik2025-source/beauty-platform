import {
  act,
  createElement as h,
  Fragment,
  useImperativeHandle,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { GestureResponderEvent, LayoutChangeEvent, TextProps, ViewProps } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientTabPager } from '../src/ClientTabPager';
import { TabBar, type ClientTab } from '../src/TabBar';
import { DICTIONARIES } from '../src/i18n';
import type { usePagerDrag } from '../src/usePagerDrag';

type Track = {
  ref: React.Ref<HTMLDivElement>;
  children: ReactNode;
  onTransitionEnd(event: { target: unknown }): void;
};
type Surface = ReturnType<typeof usePagerDrag> & { children: ReactElement<Track> };
type Button = ViewProps & { onPress(): void; children: [ReactElement, ReactElement<TextProps>] };
const buttons = new Map<string, Button>();
const panels = new Map<string, ViewProps>();
const pages: HTMLDivElement[] = [];
let surface: Surface;
let bar: ViewProps;
let lensWidth: number | undefined;
let available: number;
let track: HTMLDivElement;
let root: Root;

function PagerHost(props: Surface) {
  surface = props;
  useImperativeHandle(props.children.props.ref, () => track, []);
  return props.children.props.children;
}

vi.mock('../src/ui', () => ({ colors: {} }));
vi.mock('react-native', async () => {
  const native = await vi.importActual<typeof import('react-native')>('react-native-web');
  return {
    ...native,
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => false,
    },
    Animated: {
      ...native.Animated,
      View({ children, pointerEvents, style }: ViewProps) {
        const box = native.StyleSheet.flatten(style)!;
        if (pointerEvents === 'none') lensWidth = Number(box.width);
        else
          available =
            320 -
            2 *
              (Number(box.marginHorizontal) +
                Number(box.paddingHorizontal) +
                Number(box.borderWidth));
        return children;
      },
    },
    View(props: ViewProps & Partial<Surface>) {
      if (props.onResponderMove) return h(PagerHost, props as Surface);
      if (props.role === 'tabpanel') {
        panels.set(props['aria-label']!, props);
        return null;
      }
      if (props.accessibilityRole === 'tablist') bar = props;
      return props.children;
    },
    Pressable(props: Button) {
      buttons.set(props.accessibilityLabel!, props);
      return null;
    },
  };
});

const t = DICTIONARIES.ru;
const labels = {
  home: t.navigation.home,
  market: t.navigation.market,
  visits: t.appTitle,
  profile: t.visits.profile,
};
const tabs = Object.keys(labels) as ClientTab[];
function Navigation() {
  const [selected, onSelect] = useState<ClientTab>('home');
  return h(
    Fragment,
    null,
    h(TabBar, { selected, onSelect, t }),
    h(ClientTabPager, { selected, onSelect, labels, swipeEnabled: true, children: labels }),
  );
}

function layout(width: number) {
  return { nativeEvent: { layout: { width } } } as LayoutChangeEvent;
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
    documentElement: { style: {} },
    createElement() {
      const page = Object.assign(new EventTarget(), {
        nodeType: 1,
        tagName: 'DIV',
        ownerDocument: document,
        style: {},
        parentElement: null,
        remove() {
          this.parentElement = null;
        },
      });
      pages.push(page as unknown as HTMLDivElement);
      return page;
    },
  });
  vi.stubGlobal('document', ownerDocument);
  track = {
    style: {},
    appendChild(page: HTMLDivElement) {
      Object.assign(page, { parentElement: track });
    },
  } as unknown as HTMLDivElement;
  root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as HTMLElement,
  );
  await act(async () => root.render(h(Navigation)));
  surface.onLayout(layout(320));
});

afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  buttons.clear();
  panels.clear();
  pages.length = 0;
});

function press(...choices: ClientTab[]) {
  act(() => {
    for (const tab of choices) buttons.get(labels[tab])!.onPress();
  });
}

function expectSelection(selected: ClientTab) {
  expect(track.style.transform).toContain(`calc(${-100 * tabs.indexOf(selected)}% + 0px)`);
  expect(pages).toHaveLength(tabs.length);
  tabs.forEach((tab, i) => {
    const active = selected === tab;
    const button = buttons.get(labels[tab])!;
    expect(button.accessibilityRole).toBe('tab');
    expect(button.accessibilityState?.selected).toBe(active);
    expect(button['aria-selected']).toBe(active);
    expect(button.children[1].props.children).toBe(labels[tab]);
    expect(panels.get(labels[tab])).toMatchObject({
      'aria-hidden': !active,
      accessibilityElementsHidden: !active,
      importantForAccessibility: active ? 'auto' : 'no-hide-descendants',
      pointerEvents: active ? 'auto' : 'none',
    });
    const page = pages[i]!;
    expect(page.inert).toBe(!active);
    expect(page.parentElement === track && page.style.display !== 'none').toBe(active);
  });
}

it('keeps the last rapid press accessible through a 200% text relayout at 320 px', () => {
  act(() => bar.onLayout!(layout(available)));
  press('visits', 'profile', 'profile');
  expectSelection('profile');
  expect(lensWidth).toBe(available / tabs.length);
  // Simulate staggered layout reports while switching away from the last tab.
  const widths = [76, 62, 84, 56];
  expect(widths.reduce((sum, width) => sum + width, 0)).toBe(available);
  for (const [i, tab] of tabs.entries()) {
    const button = buttons.get(labels[tab])!;
    const caption = button.children[1].props;
    expect(caption.allowFontScaling).not.toBe(false);
    expect(caption.maxFontSizeMultiplier || Infinity).toBeGreaterThanOrEqual(2);
    expect(caption.numberOfLines).toBeUndefined();
    act(() => button.onLayout!(layout(widths[i]!)));
    if (i === 1) press('home', 'market', 'visits');
  }
  expectSelection('visits');
  expect(lensWidth).toBe(widths[2]);
  press('visits', 'visits');
  expectSelection('visits');
});

it('ignores a late swipe release and transition end after rapid tab presses', () => {
  const touch = (pageX: number) =>
    ({
      target: 1,
      nativeEvent: { pageX, pageY: 100, touches: [{}] },
    }) as unknown as GestureResponderEvent;
  const end = touch(60);
  surface.onStartShouldSetResponderCapture(touch(180));
  expect(surface.onMoveShouldSetResponderCapture(end)).toBe(true);
  surface.onResponderMove(end);
  expect(pages[1]!.parentElement).toBe(track);
  expect(pages[1]!.inert).toBe(true);
  const release = surface.onResponderRelease;
  press('profile');
  expect(track.style.transition).toContain('transform');
  press('market', 'visits');
  expectSelection('visits');
  act(() => release(end));
  surface.children.props.onTransitionEnd({ target: track });
  expectSelection('visits');
});
