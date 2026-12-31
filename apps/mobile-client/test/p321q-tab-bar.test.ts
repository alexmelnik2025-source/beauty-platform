import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { TabBar, type ClientTab } from '../src/TabBar';
import { DICTIONARIES, LOCALES } from '../src/i18n';

type Button = {
  accessibilityRole: string;
  accessibilityLabel: string;
  accessibilityState: { selected: boolean };
  'aria-selected': boolean;
  style: { minWidth: number; minHeight: number; flexShrink: number };
  onPress(): void;
};
const buttons: Button[] = [];
const { query, spring, remove } = vi.hoisted(() => {
  const query = vi.fn(async () => true);
  const spring = vi.fn();
  const remove = vi.fn();
  return { query, spring, remove };
});
let layout: (event: { nativeEvent: { layout: { width: number } } }) => void;
let available: number;
let position: { value: number };
vi.mock('../src/ui', () => ({ colors: {} }));
vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  StyleSheet: { create: (s: unknown) => s },
  PanResponder: { create: () => ({}) },
  AccessibilityInfo: { isReduceMotionEnabled: query, addEventListener: () => ({ remove }) },
  Animated: {
    Value: class {
      value = 0;
      setValue(value: number) {
        this.value = value;
      }
      interpolate() {
        return 1;
      }
    },
    spring,
    View({
      children,
      style,
      pointerEvents,
    }: {
      children: ReactNode;
      style: [
        { marginHorizontal: number; paddingHorizontal: number; borderWidth: number },
        { transform: [{ translateX: { value: number } }] },
      ];
      pointerEvents?: string;
    }) {
      if (pointerEvents === 'none') position = style[1].transform[0].translateX;
      else {
        const bar = style[0];
        available = 320 - 2 * (bar.marginHorizontal + bar.paddingHorizontal + bar.borderWidth);
      }
      return children;
    },
  },
  View(props: { children: ReactNode; accessibilityRole?: string; onLayout: typeof layout }) {
    if (props.accessibilityRole === 'tablist') {
      buttons.length = 0;
      layout = props.onLayout;
    }
    return props.children;
  },
  Pressable(props: Button) {
    buttons.push(props);
    return null;
  },
  Text: () => null,
}));
const tabs: ClientTab[] = ['home', 'market', 'visits', 'profile'];
let root: ReturnType<typeof createRoot>;
function mount() {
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
    }) as unknown as Element,
  );
}
afterEach(() => {
  act(() => root.unmount());
  expect(remove).toHaveBeenCalledTimes(1);
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
it.each(LOCALES)('keeps four touch targets and one selected tab at 320px (%s)', async (locale) => {
  mount();
  const t = DICTIONARIES[locale];
  const onSelect = vi.fn();
  for (const selected of tabs) {
    await act(async () => root.render(TabBar({ selected, t, onSelect })));
    expect(buttons.map((b) => b.accessibilityLabel)).toEqual([
      t.navigation.home,
      t.navigation.market,
      t.appTitle,
      t.visits.profile,
    ]);
    expect(buttons.reduce((sum, b) => sum + b.style.minWidth, 0)).toBeLessThanOrEqual(available);
    buttons.forEach((b, i) => {
      expect(b.accessibilityRole).toBe('tab');
      expect(b.accessibilityState.selected).toBe(tabs[i] === selected);
      expect(b['aria-selected']).toBe(tabs[i] === selected);
      expect(b.style.minWidth).toBeGreaterThanOrEqual(44);
      expect(b.style.minHeight).toBeGreaterThanOrEqual(44);
      expect(b.style.flexShrink).toBeGreaterThan(0);
    });
    buttons[tabs.indexOf(selected)]!.onPress();
  }
  expect(onSelect.mock.calls).toEqual(tabs.map((id) => [id]));
});
it('keeps motion reduced if the system preference cannot be read', async () => {
  mount();
  query.mockRejectedValueOnce(new Error('Unavailable'));
  const select = async (selected: ClientTab) =>
    act(async () => root.render(TabBar({ selected, t: DICTIONARIES.en, onSelect: vi.fn() })));
  await select('home');
  act(() => layout({ nativeEvent: { layout: { width: available } } }));
  await select('profile');
  expect(position.value).toBe((available * 3) / 4);
  expect(spring).not.toHaveBeenCalled();
});
