import { Children, isValidElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { CalendarHeader } from '../src/screens/CalendarHeader';

const platform = vi.hoisted(() => ({ OS: 'web' }));
vi.mock('react-native', () => ({
  Platform: platform,
  View: 'View',
  Text: 'Text',
  ScrollView: 'ScrollView',
  StyleSheet: { create: (styles: object) => styles },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
vi.mock('../src/ui', () => ({ Pressable: 'Pressable', Button: 'Button', colors: {} }));
vi.mock('../src/screens/ClientFiltersSheet', () => ({ ClientFiltersSheet: 'Sheet' }));
vi.mock('../src/screens/WeekStrip', () => ({ WeekStrip: 'WeekStrip' }));
vi.mock('../src/calendarNavigation', () => ({ useCalendarNavigation: () => ({}) }));
vi.mock('../src/useReducedMotion', () => ({ useReducedMotion: () => true }));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useId: () => 'hours',
  useRef: () => ({ current: null }),
  useState: () => ['2026-12-01', vi.fn()],
}));

type Day = {
  testID?: string;
  children?: ReactNode;
  accessibilityLabel?: string;
  'aria-current'?: string;
  'aria-pressed'?: boolean;
};
function days(tree: ReactNode): Day[] {
  return Children.toArray(tree).flatMap((child) => {
    if (!isValidElement<Day>(child)) return [];
    return child.props.testID?.startsWith('pick-') ? [child.props] : days(child.props.children);
  });
}

describe.each(LOCALES)('month picker (%s)', (locale) => {
  const t = DICTIONARIES[locale];
  function picker(os: string) {
    platform.OS = os;
    return days(
      CalendarHeader({
        locale,
        t,
        date: '2026-12-31',
        today: '2027-01-01',
        hours: '',
        summary: '',
        unread: 0,
        canFilter: false,
        staff: [],
        staffId: null,
        onDate: vi.fn(),
        onStaff: vi.fn(),
        onWeek: vi.fn(),
        onBell: vi.fn(),
        onSummary: vi.fn(),
        weekPinned: true,
        onPinWeek: vi.fn(),
      }),
    );
  }

  it('distinguishes the current salon day from the selection on web', () => {
    const grid = picker('web');
    expect(grid.filter((day) => day['aria-pressed']).map((day) => day.testID)).toEqual([
      'pick-2026-12-31',
    ]);
    expect(grid.filter((day) => day['aria-current'] === 'date').map((day) => day.testID)).toEqual([
      'pick-2027-01-01',
    ]);
  });

  it.each(['ios', 'android'])('speaks today only on the salon day on %s', (os) => {
    expect(
      picker(os)
        .filter((day) => day.accessibilityLabel?.includes(t.day.today))
        .map((day) => day.testID),
    ).toEqual(['pick-2027-01-01']);
  });

  it('announces the year when the date falls outside the heading year', () => {
    expect(
      picker('web').find((day) => day.testID === 'pick-2027-01-02')?.accessibilityLabel,
    ).toContain('2027');
  });
});
