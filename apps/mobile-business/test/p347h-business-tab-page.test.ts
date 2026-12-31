import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TabBarLens } from '../src/TabBarLens';
import { settle } from '../src/tabBarMotion';
import { TabPageContext, useTabPage } from '../src/tabPage';
import { useReducedMotion } from '../src/useReducedMotion';

type Button = {
  'aria-selected': boolean;
  accessibilityState: { selected: boolean };
  onPress(): void;
};
let buttons: Button[];
let measure: (event: { nativeEvent: { layout: { width: number } } }) => void;
let lensVisible: boolean;

vi.mock('../src/useReducedMotion', () => ({ useReducedMotion: vi.fn() }));
vi.mock('../src/tabBarMotion', () => ({ settle: vi.fn() }));
vi.mock('react-native', async () => {
  const rn = await vi.importActual<typeof import('react-native')>('react-native-web');
  return {
    ...rn,
    Animated: { ...rn.Animated, View: ({ children }: { children: ReactNode }) => children },
    View(props: {
      children: ReactNode;
      accessibilityRole?: string;
      onLayout: typeof measure;
      pointerEvents?: string;
    }) {
      if (props.accessibilityRole === 'tablist') {
        measure = props.onLayout;
        buttons = [];
        lensVisible = false;
      }
      if (props.pointerEvents === 'none') lensVisible = true;
      return props.children;
    },
    Pressable(props: Button) {
      buttons.push(props);
      return null;
    },
  };
});

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(useReducedMotion).mockReturnValue(false);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  root = createRoot(
    Object.assign(new EventTarget(), { nodeType: 11, ownerDocument: new EventTarget() }),
  );
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

const tabs = [
  { id: 'calendar', label: 'Calendar' },
  { id: 'clients', label: 'Clients' },
  { id: 'shop', label: 'Shop' },
];
const onSelect = vi.fn();
function renderBar(selected: string) {
  act(() => root.render(h(TabBarLens<string>, { tabs, selected, onSelect })));
}
function selectedTabs() {
  return buttons.filter((button) => {
    expect(button['aria-selected']).toBe(button.accessibilityState.selected);
    return button['aria-selected'];
  });
}

it('hides the lens for an unknown selection until the parent accepts a tab press', () => {
  renderBar('clients');
  act(() => measure({ nativeEvent: { layout: { width: 300 } } }));
  expect(lensVisible).toBe(true);
  renderBar('unknown');
  expect(lensVisible).toBe(false);
  expect(selectedTabs()).toEqual([]);
  expect(onSelect).not.toHaveBeenCalled();

  buttons[2]!.onPress();
  expect(onSelect.mock.calls).toEqual([['shop']]);
  expect(selectedTabs()).toEqual([]);
  renderBar('shop');
  expect(lensVisible).toBe(true);
  expect(selectedTabs()).toEqual([buttons[2]]);
});

it('stops animating immediately when reduced motion changes and resumes on the next switch', () => {
  renderBar('calendar');
  act(() => measure({ nativeEvent: { layout: { width: 300 } } }));
  renderBar('clients');
  vi.mocked(useReducedMotion).mockReturnValue(true);
  renderBar('clients');
  renderBar('shop');
  vi.mocked(useReducedMotion).mockReturnValue(false);
  renderBar('shop');
  renderBar('calendar');
  expect(vi.mocked(settle).mock.calls.map(([, , offset, animate]) => [offset, animate])).toEqual([
    [0, false],
    [100, true],
    [100, false],
    [200, false],
    [200, false],
    [0, true],
  ]);
});

function Page({ nested }: { nested?: boolean }) {
  const active = useTabPage(nested);
  pageActive(active);
  return null;
}
const pageActive = vi.fn();

it('treats a standalone nested screen as active outside the pager', () => {
  act(() => root.render(h(Page, { nested: true })));
  expect(pageActive).toHaveBeenLastCalledWith(true);
});

it('releases the nested screen on tab switch, back and unmount', () => {
  const setNested = vi.fn();
  function show(active: boolean, nested?: boolean) {
    act(() =>
      root.render(
        h(TabPageContext.Provider, { value: { active, setNested } }, h(Page, { nested })),
      ),
    );
    expect(pageActive).toHaveBeenLastCalledWith(active);
  }
  show(false, true);
  show(true);
  expect(setNested).not.toHaveBeenCalled();
  show(true, true);
  show(false, true);
  expect(setNested.mock.calls).toEqual([[true], [false]]);
  show(true, true);
  show(true, false);
  expect(setNested.mock.calls).toEqual([[true], [false], [true], [false]]);
  setNested.mockClear();
  show(true, true);
  act(() => root.render(null));
  expect(setNested.mock.calls).toEqual([[true], [false]]);
});
