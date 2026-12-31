import { expect, it, jest } from '@jest/globals';
import { Children, createElement as h, type ReactElement, type ComponentProps } from 'react';
import { Text, StyleSheet, type TextProps } from 'react-native';
import type { Calendar, StaffList } from '../src/api';
import { calendarForTeam } from '../src/calendarColumns';
import { CalendarColumnHeader } from '../src/CalendarColumnHeader';
import { CalendarScope } from '../src/screens/CalendarScope';
import type { FilterChip } from '../src/screens/ClientFiltersSheet';
import { DICTIONARIES } from '../src/i18n';

jest.mock('react-native', () => ({
  ...jest.requireActual<typeof import('react-native')>('react-native-web'),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
jest.mock('react', () => ({
  ...jest.requireActual<typeof import('react')>('react'),
  useState: () => [true, jest.fn()],
}));

const name = 'Władysława Wysocka-Kowalewska';
const salon = { role: 'staff', locationId: 'local' } as const;
it.each([true, false])(
  'keeps the only specialist’s directory name when the day lacks it (everyone=%s)',
  (everyone) => {
    const days = [
      { date: '2026-12-31', intervals: [] },
      { date: '2027-01-01', intervals: [] },
    ];
    const day = { staff: [{ id: 'a', displayName: ' ', days }] } as unknown as Calendar;
    const team = [{ id: 'a', displayName: name }] as StaffList;
    expect(calendarForTeam(day, team, salon, 'a', everyone).staff).toEqual([
      { id: 'a', displayName: name, days },
    ]);
  },
);
it('skips missing specialists and entries without ids in partial responses', () => {
  const day = { staff: [null, {}, { id: 'a', displayName: name }] } as unknown as Calendar;
  const team = [null, {}] as unknown as StaffList;
  for (const everyone of [false, true])
    expect(calendarForTeam(day, team, salon, 'a', everyone).staff).toEqual([
      { id: 'a', displayName: name, days: [] },
    ]);
});
it.each([true, false])(
  'bounds the visible name and preserves the spoken label (expanded=%s)',
  (expanded) => {
    const offDuty = DICTIONARIES.pl.day.offDuty;
    const header = CalendarColumnHeader({
      'aria-expanded': expanded,
      accessibilityLabel: name,
      offDuty,
      children: [
        expanded && h(Text, { key: 'avatar', style: { width: 26 } }, 'WW'),
        h(Text, { key: 'name', numberOfLines: 1, style: { fontSize: 24 } }, name),
      ],
    });
    const button = Children.only(header.props.children);
    expect(button.props.accessibilityLabel).toBe(name + ' · ' + offDuty);
    const label = Children.toArray(button.props.children).at(-1) as ReactElement<TextProps>;
    expect(StyleSheet.flatten(label.props.style)).toMatchObject({ maxWidth: '100%', fontSize: 24 });
  },
);
it('applies a changed scope only once even before the sheet has disappeared', () => {
  const onChange = jest.fn();
  const tree = CalendarScope({ own: false, t: DICTIONARIES.pl, onChange });
  const sheet = tree.props.children[1];
  const own = sheet.props.children[1] as ReactElement<ComponentProps<typeof FilterChip>>;
  own.props.onPress();
  own.props.onPress();
  expect(onChange.mock.calls).toEqual([[true]]);
});
