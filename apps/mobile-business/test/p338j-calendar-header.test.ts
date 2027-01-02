import { Children, isValidElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { CalendarHeader } from '../src/screens/CalendarHeader';

const viewport = vi.hoisted(() => ({ width: 320, fontScale: 1 }));
vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  View: 'View',
  Text: 'Text',
  ScrollView: 'ScrollView',
  StyleSheet: { create: (styles: object) => styles },
  useWindowDimensions: () => viewport,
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
  useState: (initial: unknown) => [initial ?? '2026-12-01', vi.fn()],
}));

type Day = {
  testID?: string;
  children?: ReactNode;
  accessibilityLabel?: string;
  style: { minWidth: number; minHeight: number };
  onPress: () => void;
};
function days(tree: ReactNode): Day[] {
  return Children.toArray(tree).flatMap((child) => {
    if (!isValidElement<Day>(child)) return [];
    return child.props.testID?.startsWith('pick-') ? [child.props] : days(child.props.children);
  });
}

describe.each(LOCALES)('month picker (%s)', (locale) => {
  const t = DICTIONARIES[locale];
  const onDate = vi.fn();
  function picker(width: number, fontScale: number) {
    Object.assign(viewport, { width, fontScale });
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
        onDate,
        onStaff: vi.fn(),
        onWeek: vi.fn(),
        onBell: vi.fn(),
        onSummary: vi.fn(),
        weekPinned: true,
        onPinWeek: vi.fn(),
      }),
    );
  }

  it.each([
    [320, 1],
    [320, 2],
    [390, 2],
    [339, 1],
    [340, 1],
  ])('keeps dates tappable at width %i and scale %i', (width, scale) => {
    const buttons = picker(width, scale);
    expect(buttons).toHaveLength(42);
    for (const button of buttons) {
      expect(button.style.minWidth).toBeGreaterThanOrEqual(44);
      expect(button.style.minHeight).toBeGreaterThanOrEqual(44);
    }
    const index = buttons.findIndex((day) => day.testID === 'pick-2026-12-31');
    for (const [offset, date] of ['2026-12-31', '2027-01-01'].entries()) {
      const button = buttons[index + offset]!;
      const text = Children.only(button.children);
      expect(isValidElement<Day>(text) && text.props.children).toBe(
        width === 340 ? Number(date.slice(-2)) : button.accessibilityLabel,
      );
      button.onPress();
      expect(onDate).toHaveBeenLastCalledWith(date);
    }
  });
});
