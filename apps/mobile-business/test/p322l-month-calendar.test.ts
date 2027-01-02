import { Children, isValidElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { INTL_LOCALE } from '../src/day';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { MonthCalendar } from '../src/screens/MonthCalendar';

vi.mock('react-native', () => vi.importActual('react-native-web'));

type Cell = {
  children?: ReactNode;
  testID?: string;
  disabled?: boolean;
  accessibilityState?: { disabled: boolean; selected: boolean };
  'aria-pressed'?: boolean;
  onPress?: () => void;
};

function children(node: Cell) {
  return Children.toArray(node.children).flatMap((element) =>
    isValidElement<Cell>(element) ? [element.props] : [],
  );
}

function calendar(month: string, overrides: Partial<Parameters<typeof MonthCalendar>[0]> = {}) {
  const props = {
    month,
    min: '2021-01-01',
    from: null,
    to: null,
    locale: 'pl' as const,
    t: DICTIONARIES.pl,
    disabled: false,
    onMonth: vi.fn(),
    onPick: vi.fn(),
    ...overrides,
  };
  const [navigation, weekdays, ...weeks] = children(MonthCalendar(props).props);
  return {
    props,
    navigation: children(navigation!),
    weekdays: children(weekdays!),
    weeks: weeks.map(children),
  };
}

// Zero-based column of the first date, with Monday at the left edge.
it.each([
  ['2021-02', 28, 0],
  ['2028-02', 29, 1],
  ['2026-04', 30, 2],
  ['2026-01', 31, 3],
  ['2026-05', 31, 4],
  ['2026-08', 31, 5],
  ['2026-11', 30, 6],
] as const)(
  'places every day of %s under its weekday and leaves adjacent months blank',
  (month, count, first) => {
    const { weeks } = calendar(month + '-01');
    expect(weeks).toHaveLength(Math.ceil((first + count) / 7));
    for (const week of weeks) expect(week).toHaveLength(7);
    weeks.flat().forEach((cell, index) => {
      const day = index - first + 1;
      if (day < 1 || day > count) {
        expect(cell.onPress).toBeUndefined();
        expect(cell.children).toBeUndefined();
        return;
      }
      expect(cell.testID).toBe('pick-' + month + '-' + String(day).padStart(2, '0'));
      expect(children(cell)[0]?.children).toBe(day);
    });
  },
);

it.each(LOCALES)('labels the columns Monday through Sunday in %s', (locale) => {
  const { weekdays } = calendar('2026-11-01', { locale, t: DICTIONARIES[locale] });
  if (locale === 'lv') {
    // Latvian "short" names are nearly whole words ("Ceturtd."): its calendars use two letters.
    const latvian = ['Pr', 'Ot', 'Tr', 'Ce', 'Pk', 'Se', 'Sv'];
    return expect(weekdays.map((cell) => cell.children)).toEqual(latvian);
  }
  const format = new Intl.DateTimeFormat(INTL_LOCALE[locale], {
    timeZone: 'UTC',
    weekday: 'short',
  });
  expect(weekdays.map((cell) => cell.children)).toEqual(
    // Portuguese "short" names are whole words, so the columns show their first three letters.
    Array.from({ length: 7 }, (_, i) => format.format(Date.UTC(2026, 10, 2 + i))).map((name) =>
      locale === 'pt' ? name.slice(0, 3) : name,
    ),
  );
});

it('allows the salon minimum and selects both ends across Sunday and Monday', () => {
  const { weeks, navigation, props } = calendar('2028-02-01', {
    min: '2028-02-27',
    from: '2028-02-27',
    to: '2028-02-28',
  });
  const days = weeks.flat().filter((cell) => cell.testID);
  expect(navigation[0]?.disabled).toBe(true);
  expect(days.filter((cell) => !cell.disabled).map((cell) => cell.testID)).toEqual([
    'pick-2028-02-27',
    'pick-2028-02-28',
    'pick-2028-02-29',
  ]);
  for (const [index, day] of days.entries()) {
    const selected = index === 26 || index === 27;
    expect(day.accessibilityState).toEqual({ disabled: index < 26, selected });
    expect(day['aria-pressed']).toBe(selected);
  }
  days.at(-1)?.onPress?.();
  expect(props.onPick).toHaveBeenCalledWith('2028-02-29');
  navigation[2]?.onPress?.();
  expect(props.onMonth).toHaveBeenCalledWith('2028-03-01');
});

it('locks both arrows and all dates while saving', () => {
  const { navigation, weeks } = calendar('2026-12-01', { disabled: true });
  expect(navigation[0]?.disabled).toBe(true);
  expect(navigation[2]?.disabled).toBe(true);
  for (const cell of weeks.flat().filter((cell) => cell.testID)) {
    expect(cell.disabled).toBe(true);
    expect(cell.accessibilityState?.disabled).toBe(true);
  }
});
