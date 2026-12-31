import { act, createElement, type ReactElement } from 'react';
import type { TextProps, ViewProps } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DICTIONARIES } from '../src/i18n';
import { MonthCalendar } from '../src/screens/MonthCalendar';

type Control = { disabled: boolean; onPress(): void };
type Day = Control & ViewProps & { children: ReactElement<TextProps> };
const days: Day[] = [];
const arrows = new Map<string, Control>();
let layout: NonNullable<ViewProps['onLayout']>;
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => ({ width: 320, fontScale: 1 }),
  View: (props: ViewProps) => {
    if (props.testID === 'month-calendar') {
      layout = props.onLayout!;
      days.length = 0;
    }
    return props.children;
  },
  Text: () => null,
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Button: (props: Control & { a11yLabel: string }) => {
    arrows.set(props.a11yLabel, props);
    return null;
  },
  Pressable: (props: Day) => {
    days.push(props);
    return null;
  },
}));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactElement): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
const t = DICTIONARIES.en;
const onMonth = vi.fn();
const onPick = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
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

function show(month: string, disabled = false) {
  arrows.clear();
  act(() =>
    root.render(
      createElement(MonthCalendar, {
        month,
        disabled,
        min: '2026-01-01',
        from: '2026-12-30',
        to: '2027-01-02',
        locale: 'en',
        t,
        onMonth,
        onPick,
      }),
    ),
  );
}

function measure(width: number) {
  act(() => layout({ nativeEvent: { layout: { width } } } as Parameters<typeof layout>[0]));
}

it.each([
  ['2027-02', 28, 'Monday'],
  ['2032-02', 29, 'Sunday'],
  ['2027-04', 30, 'Thursday'],
  ['2027-05', 31, 'Saturday'],
] as const)('rebuilds the narrow list for %s after leaving January', (month, count, first) => {
  show('2027-01-01');
  measure(320 - 32 - 18);
  show(month + '-01');
  expect(days[0]?.children.props.children).toBe('1 · ' + first);
  const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone: 'UTC' });
  expect(days.map((day) => [day.testID, day.children.props.children])).toEqual(
    Array.from({ length: count }, (_, i) => {
      const date = month + '-' + String(i + 1).padStart(2, '0');
      return ['pick-' + date, i + 1 + ' · ' + weekday.format(new Date(date))];
    }),
  );
  days.at(-1)!.onPress();
  expect(onPick).toHaveBeenCalledWith(month + '-' + count);
});

it('updates the visible year and selection while locked, then resumes from January', () => {
  show('2026-12-01');
  measure(320 - 32 - 18);
  arrows.get(t.day.nextMonth)!.onPress();
  expect(onMonth).toHaveBeenCalledWith('2027-01-01');
  show('2026-12-01', true);
  expect(days.at(-1)?.testID).toBe('pick-2026-12-31');
  show('2027-01-01', true);
  expect(arrows.get(t.day.previousMonth)?.disabled).toBe(true);
  expect(arrows.get(t.day.nextMonth)?.disabled).toBe(true);
  expect(days).toHaveLength(31);
  days.forEach((day, i) => {
    expect(day.testID).toBe('pick-2027-01-' + String(i + 1).padStart(2, '0'));
    expect(day.disabled).toBe(true);
    expect(day.accessibilityState).toEqual({ selected: i < 2, disabled: true });
  });
  expect(days[0]?.children.props.children).toBe('1 · Friday');
  expect(onMonth).toHaveBeenCalledTimes(1);
  expect(onPick).not.toHaveBeenCalled();

  show('2027-01-01');
  measure(320);
  expect(days[0]?.children.props.children).toBe(1);
  expect(days[0]?.accessibilityState).toEqual({ selected: true, disabled: false });
  expect(days[0]?.disabled).toBe(false);
  days[0]!.onPress();
  expect(onPick).toHaveBeenCalledWith('2027-01-01');
  expect(arrows.get(t.day.previousMonth)?.disabled).toBe(false);
  expect(arrows.get(t.day.nextMonth)?.disabled).toBe(false);
  arrows.get(t.day.previousMonth)!.onPress();
  expect(onMonth).toHaveBeenLastCalledWith('2026-12-01');
});
