import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { Animated as RNAnimated } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TabBar, type ClientTab } from '../src/TabBar';
import { DICTIONARIES, LOCALES } from '../src/i18n';

type Layout = { onLayout(event: { nativeEvent: { layout: { width: number } } }): void };
type Button = Layout & {
  accessibilityRole: string;
  accessibilityLabel: string;
  accessibilityState: { selected: boolean };
  'aria-selected': boolean;
  onPress(): void;
};
type Value = { __getValue(): number };
type Lens = {
  width: number;
  transform: [{ translateX: Value }, { scaleX: Value }, { scaleY: Value }];
};
let track: Layout;
let lens: Lens;
let buttons: Button[];
let labels: string[];
let changeMotion: (enabled: boolean) => void;
const initialMotion = vi.fn<() => Promise<boolean>>();
const onSelect = vi.fn();

vi.mock('../src/ui', () => ({ colors: {} }));
vi.mock('react-native', async () => {
  // Bypass react-native-web's instant AnimatedMock and run springs on the JS clock so a second selection can interrupt them.
  const { default: Animated } = await vi.importActual<{
    default: typeof RNAnimated;
  }>('react-native-web/dist/cjs/vendor/react-native/Animated/AnimatedImplementation.js');
  return {
    Platform: { OS: 'web' },
    StyleSheet: { create: (styles: unknown) => styles },
    PanResponder: { create: () => ({}) },
    AccessibilityInfo: {
      isReduceMotionEnabled: () => initialMotion(),
      addEventListener(event: string, handler: typeof changeMotion) {
        if (event === 'reduceMotionChanged') changeMotion = handler;
        return { remove: vi.fn() };
      },
    },
    View(props: Layout & { accessibilityRole?: string; children: ReactNode }) {
      if (props.accessibilityRole === 'tablist') {
        track = props;
        buttons = [];
        labels = [];
      }
      return props.children;
    },
    Pressable(props: Button & { children: ReactNode }) {
      buttons.push(props);
      return props.children;
    },
    Text({ children }: { children: string }) {
      labels.push(children);
      return null;
    },
    Animated: {
      Value: Animated.Value,
      parallel: Animated.parallel,
      sequence: Animated.sequence,
      spring: (value: RNAnimated.Value, config: RNAnimated.SpringAnimationConfig) =>
        Animated.spring(value, { ...config, useNativeDriver: false }),
      timing: (value: RNAnimated.Value, config: RNAnimated.TimingAnimationConfig) =>
        Animated.timing(value, { ...config, useNativeDriver: false }),
      View(props: { pointerEvents?: string; style: [unknown, Lens]; children: ReactNode }) {
        if (props.pointerEvents === 'none') lens = props.style[1];
        return props.children;
      },
    },
  };
});

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) =>
    setTimeout(() => frame(Date.now()), 16),
  );
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
  initialMotion.mockResolvedValue(false);
  onSelect.mockClear();
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as Element,
  );
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function select(selected: ClientTab, t = DICTIONARIES.pl) {
  await act(async () => root.render(TabBar({ selected, t, onSelect })));
}
function layout(target: Layout, width: number) {
  target.onLayout({ nativeEvent: { layout: { width } } });
}
const available = 320 - 2 * (12 + 8 + 1);
const x = () => lens.transform[0].translateX.__getValue();
function expectRest(offset: number) {
  expect(x()).toBe(offset);
  expect(lens.transform[1].scaleX.__getValue()).toBe(1);
  expect(lens.transform[2].scaleY.__getValue()).toBe(1);
}

it('retargets an unfinished spring to the last selected tab', async () => {
  await select('home');
  act(() => layout(track, available));
  await select('profile');
  vi.advanceTimersByTime(64);
  expect(x()).toBeGreaterThan(0);
  expect(x()).toBeLessThan((3 * available) / 4);
  await select('market');
  vi.runAllTimers();
  expectRest(available / 4);
  expect(buttons.map((b) => b['aria-selected'])).toEqual([false, true, false, false]);
  expect(onSelect).not.toHaveBeenCalled();
});

it('stops both position and stretch immediately when reduced motion is enabled', async () => {
  await select('home');
  act(() => layout(track, available));
  await select('visits');
  vi.advanceTimersByTime(32);
  expect(lens.transform[1].scaleX.__getValue()).not.toBe(1);
  act(() => changeMotion(true));
  expectRest(available / 2);
  await select('profile');
  expectRest((3 * available) / 4);
  vi.runAllTimers();
  expectRest((3 * available) / 4);
});

it('keeps a newer motion preference when the initial query resolves late', async () => {
  let resolve!: (value: boolean) => void;
  initialMotion.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  await select('home');
  act(() => layout(track, available));
  act(() => changeMotion(true));
  await act(async () => resolve(false));
  await select('market');
  expectRest(available / 4);
});

it.each(LOCALES)(
  'keeps visible and spoken labels in sync after remeasurement at 320 px (%s)',
  async (locale) => {
    const t = DICTIONARIES[locale];
    await select('visits', t);
    act(() => layout(track, available));
    expectRest(available / 2);
    // Simulate unequal widths reported after enlarging the text.
    act(() => [64, 82, 72, 60].forEach((width, i) => layout(buttons[i]!, width)));
    expectRest(146);
    expect(lens.width).toBe(72);
    expect(labels).toEqual([t.navigation.home, t.navigation.market, t.appTitle, t.visits.profile]);
    expect(buttons.map((b) => b.accessibilityLabel)).toEqual(labels);
    buttons.forEach((button, i) => {
      expect(button.accessibilityRole).toBe('tab');
      expect(button.accessibilityState.selected).toBe(i === 2);
      expect(button['aria-selected']).toBe(i === 2);
      button.onPress();
    });
    expect(onSelect.mock.calls).toEqual([['home'], ['market'], ['visits'], ['profile']]);
  },
);
