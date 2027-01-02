import { describe, expect, it, jest } from '@jest/globals';
import { Children, isValidElement, type ReactNode } from 'react';
import { dayTitle } from '../src/day';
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
const mockNavigation = {
  open: jest.fn(),
  jump: { current: {} as object | null },
  strip: { current: null },
};
jest.mock('react', () => ({
  ...jest.requireActual<typeof import('react')>('react'),
  useId: () => 'hours-id',
  useRef: (current: unknown) => ({ current }),
  useMemo: (compute: () => unknown) => compute(),
  useEffect: () => undefined,
  useLayoutEffect: () => undefined,
  // Only the month starts empty. The week strip keeps its own state for one render.
  useState: (initial: unknown) =>
    initial === null
      ? [
          mockMonth,
          (month: string | null) => {
            mockMonth = month;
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
  lt: ['gruodžio 31 d.', 'ketvirtadienis'],
  de: ['31. Dezember', 'Donnerstag'],
  fr: ['31 décembre', 'jeudi'],
  es: ['31 de diciembre', 'jueves'],
  it: ['31 dicembre', 'giovedì'],
  pt: ['31 de dezembro', 'quinta-feira'],
  lv: ['31. decembris', 'Ceturtdiena'],
  et: ['31. detsember', 'neljapäev'],
  cs: ['31. prosince', 'čtvrtek'],
  sk: ['31. decembra', 'štvrtok'],
  nl: ['31 december', 'donderdag'],
  ro: ['31 decembrie', 'joi'],
  bg: ['31 декември', 'четвъртък'],
  hr: ['31. prosinca', 'četvrtak'],
  sl: ['31. december', 'četrtek'],
  da: ['31. december', 'torsdag'],
  sv: ['31 december', 'torsdag'],
  fi: ['31. joulukuuta', 'torstai'],
  el: ['31 Δεκεμβρίου', 'Πέμπτη'],
  hu: ['december 31.', 'csütörtök'],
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

  it('describes the day with its visible hours only when available', () => {
    const { props, render } = header(locale);
    const view = render();
    const heading = view.find((node) => node.accessibilityRole === 'header');
    const id = heading['aria-describedby'];
    expect(id).toBeTruthy();
    expect(content(view.find((node) => node.nativeID === id))).toBe(props.hours);
    props.hours = '';
    expect(
      render().find((node) => node.accessibilityRole === 'header')['aria-describedby'],
    ).toBeUndefined();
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
    render().byId('calendar-date').onPress!();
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
