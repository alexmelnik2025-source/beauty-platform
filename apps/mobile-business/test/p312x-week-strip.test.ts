import { Children, isValidElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { WeekStrip, WEEKS } from '../src/screens/WeekStrip';

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  ScrollView: 'ScrollView',
  View: 'View',
  Text: 'Text',
  StyleSheet: { create: (styles: object) => styles },
  useWindowDimensions: () => ({ width: 390 }),
}));
vi.mock('../src/ui', () => ({ Pressable: 'Pressable', colors: {} }));
vi.mock('../src/usePagerDrag', () => ({ weekStripId: 'week-strip' }));

// Keep the strip mounted across controlled date changes.
const slots: unknown[] = [];
let cursor = 0;
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState(initial: unknown) {
    const i = cursor++;
    if (!(i in slots)) slots[i] = initial;
    return [
      slots[i],
      (value: unknown) => {
        slots[i] = value;
      },
    ];
  },
  useRef(current: unknown) {
    return (slots[cursor++] ??= { current });
  },
  useLayoutEffect(effect: () => void, [target]: number[]) {
    const i = cursor++;
    if (slots[i] !== target) {
      slots[i] = target;
      effect();
    }
  },
  useEffect: () => {},
}));

type Props = {
  children?: ReactNode;
  testID?: string;
  onScrollBeginDrag?: () => void;
  onScrollEndDrag?: () => void;
  onScroll?: (event: object) => void;
  onMomentumScrollEnd?: (event: object) => void;
};
function nodes(tree: ReactNode): Props[] {
  return Children.toArray(tree).flatMap((node): Props[] =>
    isValidElement<Props>(node) ? [node.props, ...nodes(node.props.children)] : [],
  );
}

it('shows the original week again after a long swipe and a calendar jump back', () => {
  const onDate = vi.fn();
  const start = '2026-12-31';
  function render(date: string) {
    cursor = 0;
    return nodes(
      WeekStrip({
        strip: { current: null },
        date,
        today: start,
        locale: 'en',
        weekday: (day) => day,
        onDate,
        onOpen: vi.fn(),
      }),
    );
  }
  const pages = render(start).find((node) => node.testID === 'week-pages')!;
  const end = { nativeEvent: { contentOffset: { x: (WEEKS + 3) * 366 } } };
  pages.onScrollBeginDrag!();
  pages.onScroll!(end);
  pages.onScrollEndDrag!();
  pages.onMomentumScrollEnd!(end);
  expect(onDate).toHaveBeenCalledWith('2027-01-21');
  expect(render('2027-01-21').some((node) => node.testID === 'day-2027-01-21')).toBe(true);
  render(start);
  const days = render(start).filter((node) => node.testID?.startsWith('day-'));
  expect(days).toHaveLength(7);
  expect(days.some((node) => node.testID === 'day-' + start)).toBe(true);
});
