import { describe, expect, it, jest } from '@jest/globals';
import { Children, isValidElement, type ReactNode } from 'react';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { CalendarHeader } from '../src/screens/CalendarHeader';
import { CalendarScope } from '../src/screens/CalendarScope';

jest.mock('react-native', () => ({
  ...jest.requireActual<typeof import('react-native')>('react-native-web'),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
jest.mock('../src/useReducedMotion', () => ({ useReducedMotion: () => true }));
jest.mock('../src/calendarNavigation', () => ({ useCalendarNavigation: () => ({}) }));
jest.mock('../src/screens/WeekStrip', () => ({ WeekStrip: 'WeekStrip' }));
jest.mock('react', () => ({
  ...jest.requireActual<typeof import('react')>('react'),
  useId: () => 'hours',
  useRef: (current: unknown) => ({ current }),
  useState: (initial: unknown) => [initial === false ? true : initial, jest.fn()],
}));

type Control = {
  testID?: string;
  children?: ReactNode;
  accessibilityLabel?: string;
  accessibilityState?: { selected: boolean };
  'aria-pressed'?: boolean;
  accessibilityRole?: string;
  onPress?: () => void;
};
function controls(tree: ReactNode): Control[] {
  return Children.toArray(tree).flatMap((node): Control[] => {
    if (!isValidElement<Control>(node)) return [];
    const p = node.props;
    return [...(p.onPress ? [p] : []), ...controls(p.children)];
  });
}

describe.each(LOCALES)('calendar controls (%s)', (locale) => {
  const t = DICTIONARIES[locale];
  const { specialist, allStaff, myCalendar } = t.navigation;
  const onStaff = jest.fn();
  function filters(staff: { id: string; displayName: string }[], staffId: string | null = null) {
    const tree = CalendarHeader({
      t,
      locale,
      staff,
      staffId,
      onStaff,
      canFilter: true,
      date: '2026-12-31',
      today: '2027-01-01',
      hours: '',
      summary: '',
      unread: 0,
      onWeek: jest.fn(),
      onBell: jest.fn(),
      onDate: jest.fn(),
      onSummary: jest.fn(),
      weekPinned: true,
      onPinWeek: jest.fn(),
    });
    return controls(tree).filter(
      (c) => c['aria-pressed'] !== undefined && c.testID !== 'calendar-pin-week',
    );
  }
  it('keeps the all-staff option when the response is empty', () => {
    expect(filters([])).toMatchObject([
      { accessibilityLabel: specialist + ': ' + allStaff, 'aria-pressed': true },
    ]);
  });
  it('keeps incomplete names distinct and selects by id', () => {
    const [, first, second] = filters(
      [{ id: 'a', displayName: '   ' }, { id: 'b' } as { id: string; displayName: string }],
      'b',
    );
    expect(first?.accessibilityLabel).toBe(specialist + ' 1');
    expect(second).toMatchObject({
      accessibilityLabel: specialist + ' 2',
      accessibilityState: { selected: true },
      'aria-pressed': true,
    });
    first!.onPress!();
    expect(onStaff).toHaveBeenLastCalledWith('a');
  });
  it('does not save the current scope again on repeated taps', () => {
    const onChange = jest.fn();
    const options = controls(CalendarScope({ t, own: true, onChange })).filter(
      (c) => c.accessibilityRole === 'radio',
    );
    const current = options.find((c) => c.accessibilityLabel === myCalendar)!;
    current.onPress!();
    current.onPress!();
    expect(onChange).not.toHaveBeenCalled();
    options.find((c) => c.accessibilityLabel === allStaff)!.onPress!();
    expect(onChange).toHaveBeenCalledWith(false);
  });
});
