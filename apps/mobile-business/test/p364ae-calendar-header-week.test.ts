import React, { act, createElement as h, useLayoutEffect, useState, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DICTIONARIES } from '../src/i18n';
import { CalendarHeader } from '../src/screens/CalendarHeader';
import { WEEKS } from '../src/screens/WeekStrip';

type ControlProps = {
  testID?: string;
  children?: ReactNode;
  title?: ReactNode;
  accessibilityLabel?: string;
  a11yLabel?: string;
  accessibilityState?: { selected: boolean };
  style?: { maxWidth?: number };
  numberOfLines?: number;
  horizontal?: boolean;
  onPress?: () => void;
  onLayout?: (event: object) => void;
  onMomentumScrollEnd?: (event: object) => void;
};

// Keep both calendar components mounted, including the sheet's navigation buttons.
const controls = new Set<ControlProps>();
function elements(child: ReactNode): ReactNode {
  if (!React.isValidElement<ControlProps>(child)) return null;
  return child.type === React.Fragment ? React.Children.map(child.props.children, elements) : child;
}
function Control(props: ControlProps) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return h(React.Fragment, null, props.title, React.Children.map(props.children, elements));
}

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  StyleSheet: { create: (styles: object) => styles },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  ScrollView: Control,
  Text: Control,
  View: Control,
}));
vi.mock('../src/ui', () => ({ Pressable: Control, Button: Control, colors: {} }));
vi.mock('../src/screens/ClientFiltersSheet', () => ({ ClientFiltersSheet: Control }));
vi.mock('../src/usePagerDrag', () => ({ weekStripId: 'week-strip' }));
vi.mock('../src/calendarNavigation', () => ({
  useCalendarNavigation: () => ({ strip: { current: null } }),
}));
vi.mock('../src/useReducedMotion', () => ({ useReducedMotion: () => true }));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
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
  vi.unstubAllGlobals();
});

const t = DICTIONARIES.en;
const name = 'Alexandra ' + 'Wellington-Smith '.repeat(12).trim();
const hours = '08:00–12:00 · 13:00–17:00 · 18:00–22:00';
const summary = '24 visits · 12,345.67 PLN · ' + 'Salon reception '.repeat(10).trim();

function mount() {
  const onDate = vi.fn();
  const onStaff = vi.fn();
  function Calendar() {
    const [date, setDate] = useState('2026-12-31');
    return h(CalendarHeader, {
      date,
      today: '2027-01-01',
      locale: 'en',
      t,
      hours,
      summary,
      unread: 0,
      canFilter: true,
      staff: [{ id: 'staff', displayName: name }],
      staffId: null,
      onDate: (day) => {
        onDate(day);
        setDate(day);
      },
      onStaff,
      onWeek: vi.fn(),
      onBell: vi.fn(),
      onSummary: vi.fn(),
      weekPinned: true,
      onPinWeek: vi.fn(),
    });
  }
  act(() => root.render(h(Calendar)));
  return { onDate, onStaff };
}

const find = (id: string) => [...controls].find((p) => p.testID === id)!;
const press = (id: string) => act(() => find(id).onPress!());
const days = () =>
  [...controls].flatMap((p) => (p.testID?.startsWith('day-') ? [p.testID.slice(4)] : []));

it('keeps the header and Monday-first strip in sync through a January jump and a swipe back', () => {
  const { onDate } = mount();
  press('day-2026-12-31');
  act(() => [...controls].find((p) => p.a11yLabel === t.day.nextMonth)!.onPress!());
  expect([...controls].some((p) => p.children === 'January 2027')).toBe(true);
  expect(onDate).not.toHaveBeenCalled();
  press('pick-2027-01-04');
  expect(find('calendar-sheet')).toBeUndefined();
  expect(find('calendar-date').accessibilityLabel).toBe('Monday 4 January');
  expect(days()[0]).toBe('2027-01-04');
  act(() => find('week-2027-01-04').onLayout!({ nativeEvent: { layout: { width: 308 } } }));
  act(() =>
    find('week-pages').onMomentumScrollEnd!({ nativeEvent: { contentOffset: { x: WEEKS * 308 } } }),
  );
  expect(days()).toEqual([
    '2026-12-28',
    '2026-12-29',
    '2026-12-30',
    '2026-12-31',
    '2027-01-01',
    '2027-01-02',
    '2027-01-03',
  ]);
  expect(find('day-2026-12-28').accessibilityState?.selected).toBe(true);
  expect(find('calendar-date').accessibilityLabel).toBe('Monday 28 December');
  press('day-2027-01-01');
  expect(find('calendar-date').accessibilityLabel).toBe(t.day.today + ' · Friday 1 January');
  expect(onDate.mock.calls).toEqual([['2027-01-04'], ['2026-12-28'], ['2027-01-01']]);
});

it('keeps long labels readable and actionable at 320 points and 200% font scale', () => {
  const { onStaff } = mount();
  expect(find('calendar-filter').horizontal).toBe(true);
  const chip = [...controls].find(
    (p) => p.accessibilityLabel === t.navigation.specialist + ': ' + name,
  )!;
  expect(chip.style?.maxWidth).toBeLessThanOrEqual(320);
  act(() => chip.onPress!());
  expect(onStaff.mock.calls).toEqual([['staff']]);
  press('calendar-date');
  expect(find('calendar-panel')).toBeDefined();
  expect([...controls].find((p) => p.children === hours)).toBeDefined();
  press('calendar-month-open');
  // Even a measured width that fits seven regular targets needs list rows at double scale.
  act(() => find('calendar-month').onLayout!({ nativeEvent: { layout: { width: 308 } } }));
  const january = 'Friday, 1 January 2027';
  expect(find('pick-2027-01-01').accessibilityLabel).toBe(t.day.today + ' · ' + january);
  for (const label of [hours, summary, name, january]) {
    const text = [...controls].find((p) => p.children === label);
    expect(text).toBeDefined();
    expect(text?.numberOfLines).toBeUndefined();
  }
});
