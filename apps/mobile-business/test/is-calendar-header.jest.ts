import { describe, expect, it, jest } from '@jest/globals';
import { Children, isValidElement, type ReactNode } from 'react';
import { dayTitle } from '../src/day';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { CalendarHeader } from '../src/screens/CalendarHeader';
import { calendarHeaderWords } from '../src/screens/calendarHeaderWords';
import { ClientFiltersSheet } from '../src/screens/ClientFiltersSheet';
import { Button } from '../src/ui';

jest.mock('react-native', () => ({
  ...jest.requireActual<typeof import('react-native')>('react-native-web'),
  useWindowDimensions: () => ({ width: 320 }),
  PanResponder: { create: (handlers: unknown) => ({ panHandlers: handlers }) },
}));
jest.mock('../src/useReducedMotion', () => ({ useReducedMotion: () => true }));
jest.mock('../src/usePagerDrag', () => ({ weekStripId: 'week-strip' }));
jest.mock('../src/calendarNavigation', () => ({ useCalendarNavigation: () => mockNavigation }));

// Preserve the header's month picker between shallow renders.
let mockMonth: string | null;
const mockNavigation = {
  open: jest.fn(),
  jump: { current: {} as object | null },
  strip: { current: null },
};
jest.mock('react', () => ({
  ...jest.requireActual<typeof import('react')>('react'),
  useRef: (current: unknown) => ({ current }),
  useMemo: (compute: () => unknown) => compute(),
  useState: () => [
    mockMonth,
    (month: string | null) => {
      mockMonth = month;
    },
  ],
}));

type NodeProps = {
  testID?: string;
  children?: ReactNode;
  accessibilityRole?: string;
  accessibilityLabel?: string;
  accessibilityState?: { selected?: boolean };
  accessibilityLiveRegion?: string;
  'aria-pressed'?: boolean;
  'aria-expanded'?: boolean;
  onPress?: () => void;
  onPanResponderRelease?: (event: unknown, gesture: { dx: number }) => void;
};

// Expand the sheet and real buttons so the tests see the roles and spoken labels.
function nodes(tree: ReactNode): NodeProps[] {
  return Children.toArray(tree).flatMap((child): NodeProps[] => {
    if (!isValidElement<NodeProps>(child)) return [];
    if (child.type === ClientFiltersSheet)
      return nodes(ClientFiltersSheet(child.props as Parameters<typeof ClientFiltersSheet>[0]));
    if (child.type === Button) return nodes(Button(child.props as Parameters<typeof Button>[0]));
    return [child.props, ...nodes(child.props.children)];
  });
}

function content(node: NodeProps): string {
  return Children.toArray(node.children)
    .map((child) => (isValidElement<NodeProps>(child) ? content(child.props) : String(child)))
    .join('');
}

function header(locale: (typeof LOCALES)[number]) {
  mockMonth = null;
  mockNavigation.jump.current = { date: '2026-12-01' };
  mockNavigation.open.mockClear();
  const props = {
    date: '2026-12-31',
    today: '2027-01-01',
    locale,
    t: DICTIONARIES[locale],
    hours: '09:00–18:00',
    summary: '120 zł',
    unread: 0,
    canFilter: true,
    staffId: null as string | null,
    staff: [
      { id: 'a', displayName: 'Anna' },
      { id: 'b', displayName: 'Marta' },
    ],
    onDate: jest.fn(),
    onStaff: jest.fn(),
    onSummary: jest.fn(),
    onBell: jest.fn(),
    onWeek: jest.fn(),
  };
  function render() {
    const tree = nodes(CalendarHeader(props));
    function find(predicate: (node: NodeProps) => boolean) {
      const matches = tree.filter(predicate);
      expect(matches).toHaveLength(1);
      return matches[0]!;
    }
    const byId = (id: string) => find((node) => node.testID === id);
    const button = (label: string) =>
      find((node) => node.accessibilityRole === 'button' && node.accessibilityLabel === label);
    return { tree, find, byId, button };
  }
  return { props, render };
}

function selected(node: NodeProps, value: boolean) {
  expect(node).toMatchObject({
    accessibilityRole: 'button',
    accessibilityState: { selected: value },
    'aria-pressed': value,
  });
}

const dates = {
  pl: ['31 grudnia', 'czwartek'],
  uk: ['31 грудня', 'четвер'],
  ru: ['31 декабря', 'четверг'],
  en: ['31 December', 'Thursday'],
} as const;

describe.each(LOCALES)('CalendarHeader (%s)', (locale) => {
  const t = DICTIONARIES[locale];
  const words = calendarHeaderWords[locale];
  const [date, weekday] = dates[locale];

  it('distinguishes the selected date from today and announces the full day', () => {
    const { props, render } = header(locale);
    const view = render();
    expect(content(view.button(date))).toBe(date + ' ⌄');
    const heading = view.find((node) => node.accessibilityRole === 'header');
    expect(heading.accessibilityLabel).toBe(dayTitle(props.date, locale));
    expect(content(heading)).toBe(weekday + ' · ' + props.hours);
    selected(view.button(dayTitle(props.date, locale)), true);
    const today = view.button(dayTitle(props.today, locale));
    selected(today, false);
    today.onPress!();
    expect(props.onDate.mock.calls).toEqual([[props.today]]);
    props.date = props.today;
    expect(content(render().button(t.day.today))).toBe(t.day.today + ' ⌄');
  });

  it('moves a week in either direction and ignores short swipes', () => {
    const { props, render } = header(locale);
    const strip = render().byId('week-' + props.date);
    for (const dx of [60, 10, -60]) strip.onPanResponderRelease!(null, { dx });
    expect(props.onDate.mock.calls).toEqual([['2026-12-24'], ['2027-01-07']]);
  });

  it('browses months across New Year without selecting until a day is pressed', () => {
    const { props, render } = header(locale);
    const trigger = render().button(date);
    expect(trigger['aria-expanded']).toBe(false);
    trigger.onPress!();
    const sheet = render();
    expect(sheet.button(date)['aria-expanded']).toBe(true);
    selected(sheet.byId('pick-' + props.date), true);
    sheet.button(t.day.nextMonth).onPress!();
    const january = render();
    const heading = january.find(
      (node) => node.accessibilityRole === 'header' && node.accessibilityLiveRegion === 'polite',
    );
    expect(content(heading)).toBe(
      new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
        new Date(props.today),
      ),
    );
    january.button(t.day.previousMonth).onPress!();
    expect(props.onDate).not.toHaveBeenCalled();
    const day = render().byId('pick-2026-12-12');
    selected(day, false);
    expect(day.accessibilityLabel).toBe(dayTitle('2026-12-12', locale));
    day.onPress!();
    expect(props.onDate.mock.calls).toEqual([['2026-12-12']]);
    expect(render().button(date)['aria-expanded']).toBe(false);
  });

  it('opens the picker from the active day, supports cancel and returns to today', () => {
    const { props, render } = header(locale);
    render().button(dayTitle(props.date, locale)).onPress!();
    render().button(t.visit.close).onPress!();
    expect(render().button(date)['aria-expanded']).toBe(false);
    expect(props.onDate).not.toHaveBeenCalled();
    render().button(date).onPress!();
    render().button(t.day.today).onPress!();
    expect(props.onDate.mock.calls).toEqual([[props.today]]);
    expect(render().button(date)['aria-expanded']).toBe(false);
  });

  it('selects a specialist or all staff and hides filters without permission', () => {
    const { props, render } = header(locale);
    const all = t.navigation.specialist + ': ' + t.navigation.allStaff;
    const marta = t.navigation.specialist + ': Marta';
    const initial = render();
    expect(content(initial.button(all))).toBe(words.all);
    selected(initial.button(all), true);
    selected(initial.button(marta), false);
    initial.button(marta).onPress!();
    props.staffId = 'b';
    const filtered = render();
    selected(filtered.button(marta), true);
    selected(filtered.button(all), false);
    filtered.button(all).onPress!();
    expect(props.onStaff.mock.calls).toEqual([['b'], [null]]);
    props.canFilter = false;
    expect(
      render().tree.some(
        (node) => node.testID === 'calendar-filter' || node.accessibilityLabel === marta,
      ),
    ).toBe(false);
  });

  it('opens the week without a stale jump and exposes summary and notification actions', () => {
    const { props, render } = header(locale);
    const view = render();
    view.button(t.week.open).onPress!();
    expect(mockNavigation.jump.current).toBeNull();
    expect(mockNavigation.open.mock.calls).toEqual([['week']]);
    expect(props.onWeek).toHaveBeenCalledTimes(1);
    expect(content(view.byId('calendar-summary'))).toContain(words.title + props.summary);
    view.button(words.open + ' · ' + words.title).onPress!();
    expect(props.onSummary).toHaveBeenCalledTimes(1);
    view.button(t.notifications.open).onPress!();
    expect(props.onBell).toHaveBeenCalledTimes(1);
    props.unread = 110;
    expect(content(render().button(t.notifications.open + ' (99+)'))).toBe('99+');
  });
});
