import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useImperativeHandle, type ReactNode, type Ref } from 'react';
import { createRoot } from 'react-dom/client';
import { useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import { DICTIONARIES } from '../src/i18n';
import { SalonAction } from '../src/screens/SalonAction';
import { SalonTabs } from '../src/screens/SalonTabs';
import type { Tab } from '../src/screens/salonSections';

type Layout = (event: LayoutChangeEvent) => void;
type Button = {
  children: ReactNode;
  accessibilityLabel: string;
  onPress: () => void;
  'aria-selected'?: boolean;
  style: object[];
};
type Label = { children: string; numberOfLines?: number; onLayout?: Layout; nativeID?: string };
const mockButtons = jest.fn((props: Button) => props.children);
const mockText = jest.fn((_props: Label) => null);
const mockScrollTo = jest.fn();
let mockLayout: Layout;
function MockScroll({
  ref,
  children,
  onLayout,
}: {
  ref: Ref<unknown>;
  children: ReactNode;
  onLayout: Layout;
}) {
  useImperativeHandle(ref, () => ({ scrollTo: mockScrollTo }));
  mockLayout = onLayout;
  return children;
}
jest.mock('react-native', () => ({
  useWindowDimensions: jest.fn(),
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: { children: ReactNode }) => children,
  Text: (props: Label) => mockText(props),
  ScrollView: (props: Parameters<typeof MockScroll>[0]) => createElement(MockScroll, props),
}));
jest.mock('../src/ui', () => ({ colors: {}, Pressable: (props: Button) => mockButtons(props) }));
jest.mock('../src/screens/useLargeText', () =>
  jest.requireActual('../src/screens/useLargeText.native'),
);

let root: ReturnType<typeof createRoot>;
function dimensions(fontScale: number) {
  jest
    .mocked(useWindowDimensions)
    .mockReturnValue({ width: 320, height: 640, scale: 2, fontScale });
}
beforeEach(() => {
  jest.clearAllMocks();
  dimensions(1);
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
afterEach(() => {
  act(() => root.unmount());
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const button = () => mockButtons.mock.calls.at(-1)![0];
const { salon } = DICTIONARIES.pl;
it.each(['', '   '])(
  'keeps the visible shop title as the accessible name for label %j',
  (label) => {
    act(() =>
      root.render(
        createElement(SalonAction, {
          icon: 'bag',
          title: salon.shopTitle,
          hint: salon.shopHint,
          label,
          expanded: false,
          onPress: jest.fn(),
        }),
      ),
    );
    expect(button()).toMatchObject({ accessibilityLabel: salon.shopTitle, 'aria-expanded': false });
  },
);

it('preserves the share cooldown and hint link across a font change and uses the latest handler', () => {
  const first = jest.fn();
  const next = jest.fn();
  const render = (onPress: () => void) =>
    act(() =>
      root.render(
        createElement(SalonAction, {
          icon: 'share',
          title: salon.share,
          hint: salon.shareHint,
          onPress,
        }),
      ),
    );
  render(first);
  const hint = mockText.mock.calls.find(([p]) => p.children === salon.shareHint)![0];
  expect(hint.nativeID).toBeTruthy();
  const now = jest.spyOn(performance, 'now').mockReturnValue(0);
  button().onPress();
  dimensions(2);
  mockText.mockClear();
  render(next);
  expect(mockText.mock.calls.map(([p]) => p.children)).toEqual([salon.share, salon.shareHint, '›']);
  expect(button()).toMatchObject({
    'aria-describedby': hint.nativeID,
    accessibilityHint: salon.shareHint,
  });
  now.mockReturnValue(299);
  button().onPress();
  expect(next).not.toHaveBeenCalled();
  now.mockReturnValue(300);
  button().onPress();
  expect(first).toHaveBeenCalledTimes(1);
  expect(next).toHaveBeenCalledTimes(1);
});

function layout(handler: Layout, width: number) {
  act(() => handler({ nativeEvent: { layout: { width } } } as LayoutChangeEvent));
}
function renderTabs(active: Tab, t = DICTIONARIES.pl, onSelect = jest.fn()) {
  const labels = {
    services: t.salon.servicesTab,
    team: t.salon.teamTab,
    reviews: t.salonReviews.title,
    about: t.salon.about,
  };
  act(() =>
    root.render(createElement(SalonTabs, { active, labels, onSelect, onLayout: jest.fn() })),
  );
  return labels;
}
it('recentres on the widest measured label and a changed viewport without selecting a tab', () => {
  const select = jest.fn();
  renderTabs('reviews', DICTIONARIES.pl, select);
  expect(mockScrollTo).not.toHaveBeenCalled();
  layout(mockLayout, 288);
  const label = mockText.mock.calls.at(-1)![0];
  expect(label.numberOfLines).toBe(1);
  layout(label.onLayout!, 100.2);
  expect(mockScrollTo).toHaveBeenLastCalledWith({ x: 133.5, animated: false });
  layout(mockLayout, 344);
  expect(mockScrollTo).toHaveBeenLastCalledWith({ x: 105.5, animated: false });
  renderTabs('services', DICTIONARIES.pl, select);
  expect(mockScrollTo).toHaveBeenLastCalledWith({ x: 0, animated: false });
  expect(select).not.toHaveBeenCalled();
});

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'wraps %s tabs at 200%% and follows controlled selection on a 320px screen',
  (locale) => {
    dimensions(2);
    const select = jest.fn();
    const t = DICTIONARIES[locale];
    const labels = renderTabs('services', t, select);
    // 320 minus the header and track insets.
    layout(mockLayout, 288);
    const buttons = mockButtons.mock.calls.slice(-4).map(([props]) => props);
    for (const [index, name] of Object.values(labels).entries()) {
      const tab = buttons[index]!;
      expect(tab).toMatchObject({
        role: 'tab',
        accessibilityLabel: name,
        'aria-selected': index === 0,
      });
      expect(Object.assign({}, ...tab.style).width).toBe(144);
      const text = mockText.mock.calls.slice(-4)[index]![0];
      expect(text.children).toBe(name);
      expect(text.numberOfLines).toBeUndefined();
    }
    buttons[2]!.onPress();
    expect(select).toHaveBeenCalledWith('reviews');
    expect(mockScrollTo).toHaveBeenLastCalledWith({ x: 0, animated: false });
    renderTabs('reviews', t, select);
    expect(mockButtons.mock.calls.slice(-4).map(([p]) => p['aria-selected'])).toEqual([
      false,
      false,
      true,
      false,
    ]);
    expect(mockScrollTo).toHaveBeenLastCalledWith({ x: 216, animated: false });
  },
);
