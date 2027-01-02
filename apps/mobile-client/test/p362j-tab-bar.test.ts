import { act, createElement as h, useState, type ReactElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { TextProps } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TabBar, type ClientTab } from '../src/TabBar';
import { DICTIONARIES } from '../src/i18n';

type Layout = { onLayout(event: { nativeEvent: { layout: { width: number } } }): void };
type Button = Layout & {
  accessibilityLabel: string;
  accessibilityState: { selected: boolean };
  'aria-selected': boolean;
  onPress(): void;
  children: [ReactElement, ReactElement<TextProps>];
};
type Track = Layout & {
  onPanResponderGrant(): void;
  onPanResponderMove(event: unknown, gesture: { moveX: number }): void;
  onPanResponderRelease(event: { nativeEvent: { pageX: number } }): void;
};
type Lens = { width: number; transform: [{ translateX: { __getValue(): number } }] };
let track: Track;
let lens: Lens | undefined;
let available: number;
let buttons: Button[];
const onSelect = vi.fn();
const animate = vi.hoisted(() => vi.fn());

vi.mock('../src/ui', () => ({ colors: {} }));
vi.mock('react-native', async () => {
  const native = await vi.importActual<typeof import('react-native')>('react-native-web');
  return {
    Platform: { OS: 'ios' },
    StyleSheet: native.StyleSheet,
    AccessibilityInfo: {
      isReduceMotionEnabled: async () => true,
      addEventListener: () => ({ remove() {} }),
    },
    PanResponder: { create: (panHandlers: Track) => ({ panHandlers }) },
    Animated: {
      Value: native.Animated.Value,
      spring: animate,
      timing: animate,
      View({
        children,
        pointerEvents,
        style,
      }: {
        children: ReactNode;
        pointerEvents?: string;
        style: [{ marginHorizontal: number; paddingHorizontal: number; borderWidth: number }, Lens];
      }) {
        if (pointerEvents === 'none') lens = style[1];
        else {
          lens = undefined;
          const bar = style[0];
          available = 320 - 2 * (bar.marginHorizontal + bar.paddingHorizontal + bar.borderWidth);
        }
        return children;
      },
    },
    View(props: Track & { accessibilityRole?: string; children: ReactNode }) {
      if (props.accessibilityRole === 'tablist') {
        track = props;
        buttons = [];
      }
      return props.children;
    },
    Pressable(props: Button) {
      buttons.push(props);
      return null;
    },
    Text: () => null,
  };
});

function Navigation({ initial, locale }: { initial: ClientTab; locale: 'en' | 'ru' }) {
  const [selected, setSelected] = useState(initial);
  return h(TabBar, {
    t: DICTIONARIES[locale],
    selected,
    onSelect(id) {
      onSelect(id);
      setSelected(id);
    },
  });
}

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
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
});

afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function measure(target: Layout, width: number) {
  target.onLayout({ nativeEvent: { layout: { width } } });
}

function expectSelection(index: number) {
  expect(buttons).toHaveLength(4);
  buttons.forEach((button, i) => {
    expect(button.accessibilityState.selected).toBe(i === index);
    expect(button['aria-selected']).toBe(i === index);
  });
}

it('recovers from a removed tab with rapid presses and updates spoken labels in place', async () => {
  const initial = 'removed' as ClientTab;
  await act(async () => root.render(h(Navigation, { initial, locale: 'en' })));
  act(() => measure(track, available));
  expectSelection(-1);
  expect(lens).toBeUndefined();
  expect(onSelect).not.toHaveBeenCalled();

  act(() => {
    buttons[3]!.onPress();
    buttons[0]!.onPress();
    buttons[2]!.onPress();
  });
  expectSelection(2);
  expect(lens?.transform[0].translateX.__getValue()).toBe(available / 2);
  act(() => root.render(h(Navigation, { initial, locale: 'ru' })));
  const t = DICTIONARIES.ru;
  const labels = [t.navigation.home, t.navigation.market, t.appTitle, t.visits.profile];
  expect(buttons.map((b) => b.accessibilityLabel)).toEqual(labels);
  expect(buttons.map((b) => b.children[1].props.children)).toEqual(labels);
  expectSelection(2);
  expect(onSelect.mock.calls).toEqual([['profile'], ['home'], ['visits']]);
  expect(animate).not.toHaveBeenCalled();
});

it('retargets the same drag after 200% text layout at 320 px and snaps back without motion', async () => {
  await act(async () => root.render(h(Navigation, { initial: 'home', locale: 'ru' })));
  act(() => measure(track, available));
  function drag() {
    act(() => {
      track.onPanResponderGrant();
      track.onPanResponderMove(null, { moveX: 145 });
      track.onPanResponderRelease({ nativeEvent: { pageX: 145 } });
    });
  }
  drag();
  expectSelection(2);

  // Simulated double-size measurements move the market/visits midpoint from 139 to 160.5.
  const widths = [88, 78, 56, 56];
  expect(widths.reduce((sum, w) => sum + w, 0)).toBe(available);
  act(() =>
    buttons.forEach((button, i) => {
      const caption = button.children[1].props;
      expect(caption.allowFontScaling).not.toBe(false);
      expect(caption.maxFontSizeMultiplier || Infinity).toBeGreaterThanOrEqual(2);
      expect(caption.numberOfLines).toBeUndefined();
      measure(button, widths[i]!);
    }),
  );
  expect(lens?.transform[0].translateX.__getValue()).toBe(166);
  drag();
  expectSelection(1);
  expect(lens?.width).toBe(78);
  expect(lens?.transform[0].translateX.__getValue()).toBe(88);
  // Dropping on the active tab must restore the offset even without a state change.
  drag();
  expect(lens?.transform[0].translateX.__getValue()).toBe(88);
  expect(onSelect.mock.calls).toEqual([['visits'], ['market'], ['market']]);
  expect(animate).not.toHaveBeenCalled();
});
