import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { AccessibilityInfo, Animated, Platform } from 'react-native';
import { TabBar, type ClientTab } from '../src/TabBar';
import { pl } from '../src/locales/pl';

type Layout = { onLayout: (event: { nativeEvent: { layout: { width: number } } }) => void };
type Button = Layout & {
  accessibilityLabel: string;
  accessibilityRole: string;
  accessibilityState: { selected: boolean };
  'aria-selected': boolean;
  onPress: () => void;
  style: { minWidth: number; flexShrink: number };
};
type Label = {
  style: unknown[];
  children: string;
  allowFontScaling?: boolean;
  numberOfLines?: number;
  maxFontSizeMultiplier?: number;
};
type Lens = { style: [unknown, { width: number; transform: [{ translateX: { value: number } }] }] };
let track: Layout;
let lens: Lens;
const buttons = new Map<string, Button>();
const labels = new Map<string, Label>();
let changeMotion: (enabled: boolean) => void;

jest.mock('../src/ui', () => ({ colors: {} }));
jest.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  StyleSheet: { create: (styles: unknown) => styles },
  PanResponder: { create: () => ({ panHandlers: {} }) },
  AccessibilityInfo: {
    isReduceMotionEnabled: jest.fn(),
    addEventListener: jest.fn((event: string, handler: typeof changeMotion) => {
      if (event === 'reduceMotionChanged') changeMotion = handler;
      return { remove: jest.fn() };
    }),
  },
  View: (props: Layout & { accessibilityRole?: string; children?: ReactNode }) => {
    if (props.accessibilityRole === 'tablist') track = props;
    return props.children;
  },
  Pressable: (props: Button & { children: ReactNode }) => {
    buttons.set(props.accessibilityLabel, props);
    return props.children;
  },
  Text: (props: Label) => {
    labels.set(props.children, props);
    return null;
  },
  Animated: {
    View: (props: Lens & { pointerEvents?: string; children: ReactNode }) => {
      if (props.pointerEvents === 'none') lens = props;
      return props.children;
    },
    Value: class {
      constructor(public value: number) {}
      setValue(value: number) {
        this.value = value;
      }
      interpolate() {
        return this;
      }
    },
    spring: jest.fn((value: Animated.Value, config: { toValue: number }) => ({
      start: () => value.setValue(config.toValue),
    })),
    timing: jest.fn(() => ({ start: jest.fn() })),
    sequence: group,
    parallel: group,
  },
}));
function group(animations: { start(): void }[]) {
  return { start: () => animations.forEach((animation) => animation.start()) };
}

let root: ReturnType<typeof createRoot>;
const onSelect = jest.fn();
beforeEach(() => {
  jest.clearAllMocks();
  buttons.clear();
  labels.clear();
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(false);
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: {} });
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
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

async function select(selected: ClientTab) {
  await act(async () => root.render(TabBar({ selected, t: pl, onSelect })));
}
function layout(target: Layout, width: number) {
  target.onLayout({ nativeEvent: { layout: { width } } });
}
function expectLens(x: number, width: number) {
  const style = lens.style[1];
  expect(style.width).toBe(width);
  expect(style.transform[0].translateX.value).toBe(x);
}

const tabs: [ClientTab, string, number, number][] = [
  ['home', 'Główna', 0, 76],
  ['market', 'Market', 76, 80],
  ['visits', 'Wizyty', 156, 68],
  ['profile', 'Profil', 224, 56],
];

it.each(tabs)(
  'positions the lens and exposes the selected tab for %s',
  async (id, name, x, width) => {
    await select(id);
    act(() => layout(track, 280));
    expectLens(tabs.findIndex(([tab]) => tab === id) * 70, 70);
    act(() => {
      for (const [, label, , size] of tabs) layout(buttons.get(label)!, size);
    });
    expectLens(x, width);
    expect(Animated.spring).not.toHaveBeenCalled();
    expect([...buttons.keys()]).toEqual(tabs.map(([, label]) => label));
    for (const [label, button] of buttons) {
      expect(button.accessibilityRole).toBe('tab');
      expect(button.accessibilityState.selected).toBe(label === name);
      expect(button['aria-selected']).toBe(label === name);
      expect(labels.has(label)).toBe(true);
    }
  },
);

it('animates a confirmed selection and stops animating when reduce motion changes', async () => {
  await select('home');
  act(() => layout(track, 280));
  buttons.get('Wizyty')!.onPress();
  expect(onSelect).toHaveBeenCalledWith('visits');
  expectLens(0, 70);
  await select('visits');
  expect(Animated.spring).toHaveBeenCalledWith(
    lens.style[1].transform[0].translateX,
    expect.objectContaining({ toValue: 140 }),
  );
  expectLens(140, 70);
  jest.clearAllMocks();
  act(() => changeMotion(true));
  await select('market');
  expectLens(70, 70);
  expect(Animated.spring).not.toHaveBeenCalled();
  expect(Animated.timing).not.toHaveBeenCalled();
});

it('honors initial reduce motion and remeasures enlarged labels on a 320 px screen', async () => {
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(true);
  await select('home');
  // Subtract the bar margins, padding and borders on both sides.
  const available = 320 - 2 * (12 + 8 + 1);
  act(() => layout(track, available));
  await select('profile');
  expectLens(208.5, 69.5);
  // Simulate native layout after text enlargement, including a wider final tab.
  act(() => {
    layout(buttons.get('Główna')!, 72);
    layout(buttons.get('Market')!, 66);
    layout(buttons.get('Wizyty')!, 60);
    layout(buttons.get('Profil')!, 80);
  });
  expectLens(198, 80);
  expect(Animated.spring).not.toHaveBeenCalled();
  expect(Animated.timing).not.toHaveBeenCalled();
  for (const [, label] of tabs) {
    const text = labels.get(label)!;
    expect(text.allowFontScaling).not.toBe(false);
    expect(text.maxFontSizeMultiplier ?? 0).toBe(0);
    expect(text.numberOfLines).toBeUndefined();
    expect(text.style).toContainEqual(expect.objectContaining({ maxWidth: '100%' }));
    expect(buttons.get(label)!.style).toMatchObject({ minWidth: 44, flexShrink: 1 });
  }
});

const point = (clientX: number, clientY: number) => ({
  nativeEvent: { clientX, clientY, pointerId: 1, isPrimary: true, button: 0 },
});
function webTrack() {
  return track as Layout &
    Record<
      'onPointerDown' | 'onPointerMove' | 'onPointerUp',
      (event: ReturnType<typeof point>) => void
    >;
}

it('ignores vertical movement on the web bar', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'web');
  try {
    await select('home');
    act(() => layout(track, 278));
    const web = webTrack();
    web.onPointerDown(point(65, 20));
    web.onPointerMove(point(75, 60));
    web.onPointerUp(point(75, 60));
    expect(onSelect).not.toHaveBeenCalled();
  } finally {
    platform.restore();
  }
});

it('ignores a release from outside after a web drag', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'web');
  try {
    await select('home');
    act(() => layout(track, 278));
    const web = webTrack();
    web.onPointerDown(point(30, 20));
    web.onPointerMove(point(170, 21));
    web.onPointerUp(point(170, 21));
    web.onPointerUp(point(250, 10));
    expect(onSelect.mock.calls).toEqual([['visits']]);
  } finally {
    platform.restore();
  }
});

it('keeps the original web drag when a second finger touches the bar', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'web');
  try {
    await select('home');
    act(() => layout(track, 278));
    const web = webTrack();
    web.onPointerDown(point(30, 20));
    web.onPointerMove(point(170, 21));
    const second = {
      nativeEvent: { ...point(80, 20).nativeEvent, pointerId: 2, isPrimary: false },
    };
    web.onPointerDown(second);
    web.onPointerUp(second);
    web.onPointerUp(point(170, 21));
    expect(onSelect.mock.calls).toEqual([['visits']]);
  } finally {
    platform.restore();
  }
});

it('does not navigate on a right-button drag', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'web');
  try {
    await select('home');
    act(() => layout(track, 278));
    const web = webTrack();
    web.onPointerDown({ nativeEvent: { ...point(30, 20).nativeEvent, button: 2 } });
    web.onPointerMove(point(170, 21));
    web.onPointerUp(point(170, 21));
    expect(onSelect).not.toHaveBeenCalled();
  } finally {
    platform.restore();
  }
});
