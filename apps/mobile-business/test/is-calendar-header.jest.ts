import { describe, expect, it, jest } from '@jest/globals';
import { Children, isValidElement, type ReactNode } from 'react';
import { dayHeading, dayTitle } from '../src/day';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { CalendarHeader } from '../src/screens/CalendarHeader';
import { calendarHeaderWords } from '../src/screens/calendarHeaderWords';
import { ClientFiltersSheet } from '../src/screens/ClientFiltersSheet';
import { settledPage, WeekStrip, weeksBetween, WEEKS } from '../src/screens/WeekStrip';
import { Button } from '../src/ui';

jest.mock('react-native', () => ({
  ...jest.requireActual<typeof import('react-native')>('react-native-web'),
  useWindowDimensions: () => ({ width: 320 }),
}));
jest.mock('../src/useReducedMotion', () => ({ useReducedMotion: () => true }));
jest.mock('../src/usePagerDrag', () => ({ weekStripId: 'week-strip' }));
jest.mock('../src/calendarNavigation', () => ({ useCalendarNavigation: () => mockNavigation }));

// Preserve the header's month picker between shallow renders.
let mockMonth: string | null;
let mockPanel: boolean;
const mockNavigation = {
  open: jest.fn(),
  jump: { current: {} as object | null },
  strip: { current: null },
};
jest.mock('react', () => ({
  ...jest.requireActual<typeof import('react')>('react'),
  useRef: (current: unknown) => ({ current }),
  useMemo: (compute: () => unknown) => compute(),
  useEffect: () => undefined,
  useLayoutEffect: () => undefined,
  // Only the month starts empty and only the panel starts closed. The week strip keeps its own state for one render.
  useState: (initial: unknown) =>
    initial === null
      ? [
          mockMonth,
          (month: string | null) => {
            mockMonth = month;
          },
        ]
      : initial === false
        ? [
            mockPanel,
            (open: boolean) => {
              mockPanel = open;
            },
          ]
        : [initial, () => undefined],
}));

type NodeProps = {
  testID?: string;
  nativeID?: string;
  'aria-describedby'?: string;
  style?: object;
  children?: ReactNode;
  accessibilityRole?: string;
  accessibilityLabel?: string;
  accessibilityState?: { selected?: boolean };
  accessibilityLiveRegion?: string;
  'aria-pressed'?: boolean;
  'aria-expanded'?: boolean;
  onPress?: () => void;
  'aria-hidden'?: boolean;
  onScrollBeginDrag?: () => void;
  onScrollEndDrag?: () => void;
  onScroll?: (event: object) => void;
  onMomentumScrollEnd?: (event: object) => void;
};

// Expand the sheet and real buttons so the tests see the roles and spoken labels.
function nodes(tree: ReactNode): NodeProps[] {
  return Children.toArray(tree).flatMap((child): NodeProps[] => {
    if (!isValidElement<NodeProps>(child)) return [];
    if (child.type === ClientFiltersSheet)
      return nodes(ClientFiltersSheet(child.props as Parameters<typeof ClientFiltersSheet>[0]));
    if (child.type === WeekStrip)
      return nodes(WeekStrip(child.props as Parameters<typeof WeekStrip>[0]));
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
  mockPanel = false;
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
    weekPinned: true,
    onPinWeek: jest.fn(),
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

describe.each(LOCALES)('CalendarHeader (%s)', (locale) => {
  const t = DICTIONARIES[locale];
  const words = calendarHeaderWords[locale];
  const date = dayHeading('2026-12-31', locale);

  it('shows the whole day, marks today for a screen reader and keeps the picked day', () => {
    const { props, render } = header(locale);
    const view = render();
    const heading = view.find((node) => node.accessibilityRole === 'header');
    expect(content(heading)).toBe(date + ' ⌄');
    expect(date.toLowerCase()).toBe(dayTitle(props.date, locale).toLowerCase());
    selected(view.byId('day-' + props.date), true);
    const today = view.byId('day-' + props.today);
    selected(today, false);
    today.onPress!();
    expect(props.onDate.mock.calls).toEqual([[props.today]]);
    props.date = props.today;
    const label = dayHeading(props.today, locale);
    expect(content(render().button(t.day.today + ' · ' + label))).toBe(label + ' ⌄');
  });

  it('opens the week, the hours and the load from the date and closes them again', () => {
    const { props, render } = header(locale);
    props.weekPinned = false;
    const has = (id: string) => render().tree.some((node) => node.testID === id);
    expect(has('week-pages') || has('calendar-panel')).toBe(false);
    render().byId('calendar-date').onPress!();
    const open = render();
    expect(open.byId('calendar-date')['aria-expanded']).toBe(true);
    open.byId('week-pages');
    expect(content(open.byId('calendar-hours'))).toBe(props.hours);
    open.button(t.week.open);
    props.hours = '';
    expect(content(render().byId('calendar-hours')).trim()).toBe('');
    render().byId('calendar-date').onPress!();
    expect(has('week-pages') || has('calendar-panel')).toBe(false);
  });

  it('pins the week so that it stays when the panel is closed', () => {
    const { props, render } = header(locale);
    props.weekPinned = false;
    render().byId('calendar-date').onPress!();
    const pin = render().button(words.pinWeek);
    selected(pin, false);
    pin.onPress!();
    expect(props.onPinWeek.mock.calls).toEqual([[true]]);
    props.weekPinned = true;
    selected(render().button(words.pinWeek), true);
    render().byId('calendar-date').onPress!();
    const closed = render();
    closed.byId('week-pages');
    expect(closed.tree.some((node) => node.testID === 'calendar-panel')).toBe(false);
  });

  it('keeps enlarged weekday labels within their day', () => {
    const { render } = header(locale);
    const view = render();
    const sunday = nodes(view.byId('day-2027-01-03').children)[0]!;
    expect(sunday.style).toMatchObject({ maxWidth: '100%' });
  });

  it('uses the day screen padding to fit seven 44 point targets at 320', () => {
    const { props, render } = header(locale);
    expect(render().byId('week-' + props.date).style).toMatchObject({ minWidth: 7 * 44 });
  });

  it('skips redundant weekday labels in the month picker', () => {
    const { render } = header(locale);
    render().byId('day-2026-12-31').onPress!();
    const labels = nodes(render().byId('calendar-month').children)[0]!;
    expect(labels['aria-hidden']).toBe(true);
  });

  it('commits a swipe once if the same momentum end arrives twice before render', () => {
    const { props, render } = header(locale);
    const strip = render().byId('week-pages');
    const end = { nativeEvent: { contentOffset: { x: (WEEKS + 1) * (320 - 24), y: 0 } } };
    strip.onMomentumScrollEnd!(end);
    strip.onMomentumScrollEnd!(end);
    expect(props.onDate.mock.calls).toEqual([['2027-01-07']]);
  });

  it('commits a week only when the strip rests on another page', () => {
    const { props, render } = header(locale);
    const at = (page: number) => ({
      nativeEvent: { contentOffset: { x: (WEEKS + page) * (320 - 24), y: 0 } },
    });
    for (const [page, days] of [
      [-1, ['2026-12-24']],
      [0.4, []],
      [0, []],
      [1, ['2027-01-07']],
      [3, ['2027-01-21']],
    ] as const) {
      props.onDate.mockClear();
      const strip = render().byId('week-pages');
      strip.onScrollBeginDrag!();
      strip.onScroll!(at(page));
      // An interrupted deceleration ends under the next finger.
      strip.onMomentumScrollEnd!(at(page));
      expect(props.onDate).not.toHaveBeenCalled();
      strip.onScrollEndDrag!();
      strip.onMomentumScrollEnd!(at(page));
      expect(props.onDate.mock.calls).toEqual(days.map((day) => [day]));
    }
  });

  it('exposes one week and marks its days once', () => {
    const { props, render } = header(locale);
    const { tree } = render();
    const days = tree.filter((node) => node.testID?.startsWith('day-'));
    expect(days.map((node) => node.testID)).toEqual(
      ['28', '29', '30', '31']
        .map((d) => 'day-2026-12-' + d)
        .concat(['01', '02', '03'].map((d) => 'day-2027-01-' + d)),
    );
    expect(tree.filter((node) => node.testID === 'week-' + props.date)).toHaveLength(1);
  });

  it('browses months across New Year without selecting until a day is pressed', () => {
    const { props, render } = header(locale);
    const sheetOpen = () => render().tree.some((node) => node.testID === 'calendar-month');
    render().byId('calendar-date').onPress!();
    expect(sheetOpen()).toBe(false);
    render().button(t.week.month).onPress!();
    const sheet = render();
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
    expect(sheetOpen()).toBe(false);
  });

  it('opens the picker from the active day, supports cancel and returns to today', () => {
    const { props, render } = header(locale);
    const sheetOpen = () => render().tree.some((node) => node.testID === 'calendar-month');
    render().byId('day-' + props.date).onPress!();
    expect(sheetOpen()).toBe(true);
    render().button(t.visit.close).onPress!();
    expect(sheetOpen()).toBe(false);
    expect(props.onDate).not.toHaveBeenCalled();
    render().byId('day-' + props.date).onPress!();
    render().button(t.day.today).onPress!();
    expect(props.onDate.mock.calls).toEqual([[props.today]]);
    expect(sheetOpen()).toBe(false);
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
    render().byId('calendar-date').onPress!();
    const view = render();
    view.button(t.week.open).onPress!();
    expect(mockNavigation.jump.current).toBeNull();
    expect(mockNavigation.open.mock.calls).toEqual([['week']]);
    expect(props.onWeek).toHaveBeenCalledTimes(1);
    expect(content(view.byId('calendar-summary'))).toBe(props.summary + '›');
    view.button([words.open, words.title, props.summary].join(' · ')).onPress!();
    expect(props.onSummary).toHaveBeenCalledTimes(1);
    view.button(t.notifications.open).onPress!();
    expect(props.onBell).toHaveBeenCalledTimes(1);
    props.unread = 110;
    expect(content(render().button(t.notifications.open + ' (99+)'))).toBe('99+');
  });
});

it('counts weeks across a year and a clock change and accepts only a page at rest', () => {
  expect(weeksBetween('2026-12-31', '2027-01-03')).toBe(0);
  expect(weeksBetween('2026-12-31', '2027-01-04')).toBe(1);
  expect(weeksBetween('2027-04-01', '2027-03-22')).toBe(-1);
  expect(weeksBetween('2026-10-20', '2027-10-19')).toBe(52);
  expect(settledPage(3 * 366, 366)).toBe(3);
  expect(settledPage(3 * 366 + 2, 366)).toBe(3);
  expect(settledPage(3 * 366 + 20, 366)).toBeNull();
  expect(settledPage(0, 0)).toBeNull();
});
