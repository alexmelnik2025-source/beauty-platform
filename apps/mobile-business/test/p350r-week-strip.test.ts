import React, { act, createElement as h, useLayoutEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WeekStrip, WEEKS } from '../src/screens/WeekStrip';
import { dayTitle } from '../src/day';
type NodeProps = {
  children?: ReactNode;
  testID?: string;
  onLayout?: (event: object) => void;
  onMomentumScrollEnd?: (event: object) => void;
  contentContainerStyle?: { width: number };
  style?: { minWidth: number };
  accessible?: boolean;
  accessibilityLabel?: string;
  accessibilityState?: { selected: boolean };
  onPress?: () => void;
  onScrollBeginDrag?: () => void;
  onScroll?: (event: object) => void;
  onScrollEndDrag?: () => void;
};
const mounted = new Set<NodeProps>();
function Control(props: NodeProps) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return typeof props.children === 'object' ? props.children : null;
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  Platform: { OS: 'ios' },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  ScrollView: Control,
  Text: Control,
  View: Control,
}));
vi.mock('../src/ui', () => ({ Pressable: Control, colors: {} }));
vi.mock('../src/usePagerDrag', () => ({ weekStripId: 'week-strip' }));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('React', React);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot({
    nodeType: 11,
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const width = 7 * 44;
const find = (id: string) => [...mounted].find((p) => p.testID === id)!;
const pages = () => find('week-pages');
const offset = (delta: number, extra = 0) => ({
  nativeEvent: { contentOffset: { x: (WEEKS + delta) * width + extra } },
});

function strip(date: string) {
  const onDate = vi.fn();
  const render = (selected: string) =>
    act(() =>
      root.render(
        h(WeekStrip, {
          strip: { current: null },
          date: selected,
          today: '2024-01-01',
          locale: 'en',
          weekday: (d) => d,
          onDate,
          onOpen: vi.fn(),
        }),
      ),
    );
  render(date);
  const layout = (size: number) =>
    act(() => find('week-' + date).onLayout!({ nativeEvent: { layout: { width: size } } }));
  expect(find('week-' + date).style?.minWidth).toBe(width);
  layout(width);
  return { onDate, render, layout };
}

it.each([
  ['2023-12-31', 1, '2024-01-07', '2024-01-01'],
  ['2024-01-01', -1, '2023-12-25', '2023-12-31'],
] as const)(
  'uses the measured width after a hidden layout and a screen reader scroll from %s',
  (date, delta, next, opposite) => {
    const { onDate, render, layout } = strip(date);
    layout(0);
    expect(pages().contentContainerStyle?.width).toBe((2 * WEEKS + 1) * width);
    act(() => pages().onMomentumScrollEnd!(offset(delta, delta * 6)));
    expect(onDate.mock.calls).toEqual([[next]]);
    render(next);
    expect([...mounted].filter((p) => p.accessible)).toHaveLength(7);
    expect(find('day-' + next)).toMatchObject({
      accessibilityState: { selected: true },
      accessibilityLabel: dayTitle(next, 'en'),
    });
    const edge = find('day-' + opposite);
    expect(edge.accessibilityLabel).toBe(dayTitle(opposite, 'en'));
    edge.onPress!();
    expect(onDate.mock.calls).toEqual([[next], [opposite]]);
  },
);

function drag() {
  act(() => {
    pages().onScrollBeginDrag!();
    pages().onScroll!(offset(1));
    pages().onScrollEndDrag!();
  });
}
function idle() {
  act(() => {
    vi.advanceTimersByTime(150);
  });
}

it('keeps Sunday when another touch stops the New Year swipe just outside the snap tolerance', () => {
  const { onDate } = strip('2023-12-31');
  drag();
  act(() => pages().onScrollBeginDrag!());
  idle();
  expect(onDate).not.toHaveBeenCalled();
  act(() => {
    pages().onScroll!(offset(1, -7));
    pages().onScrollEndDrag!();
  });
  idle();
  expect(onDate).not.toHaveBeenCalled();
  act(() => pages().onMomentumScrollEnd!(offset(0)));
  expect(onDate).not.toHaveBeenCalled();
});

it('cancels the pending Sunday swipe when Monday is picked before idle', () => {
  const { render, onDate } = strip('2023-12-31');
  drag();
  render('2024-01-01');
  idle();
  expect(onDate).not.toHaveBeenCalled();
  expect(find('day-2024-01-01').accessibilityState?.selected).toBe(true);
});

it('does not deliver a pending week after leaving the calendar', () => {
  const { onDate } = strip('2023-12-31');
  drag();
  act(() => root.render(null));
  idle();
  expect(onDate).not.toHaveBeenCalled();
});
