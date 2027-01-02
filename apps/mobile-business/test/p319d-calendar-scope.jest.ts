import { describe, expect, it, jest } from '@jest/globals';
import { Children, type ReactElement } from 'react';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { CalendarScope } from '../src/screens/CalendarScope';
import { Pressable } from '../src/ui';

jest.mock('react-native', () => jest.requireActual('react-native-web'));

type Chip = ReactElement<{
  onPress: () => void;
  accessibilityLabel: string;
  children: ReactElement<{ children: string }>;
}>;

describe.each(LOCALES)('CalendarScope (%s)', (locale) => {
  const t = DICTIONARIES[locale];
  const { calendar, allStaff, myCalendar } = t.navigation;

  it('has distinct choices and complete spoken labels', () => {
    for (const word of [calendar, allStaff, myCalendar]) expect(word).toMatch(/\S/);
    expect(allStaff).not.toBe(myCalendar);
  });

  it.each([false, true])('shows both choices and switches once from own=%s', (own) => {
    const onChange = jest.fn<(value: boolean) => void>();
    const tree = CalendarScope({ t, own, onChange });
    expect(tree.props).toMatchObject({
      accessibilityRole: 'radiogroup',
      accessibilityLabel: calendar,
    });
    const chips = Children.toArray(tree.props.children) as Chip[];
    expect(chips.map((chip) => chip.props.accessibilityLabel)).toEqual([myCalendar, allStaff]);
    for (const [index, chip] of chips.entries()) {
      expect(chip.type).toBe(Pressable);
      expect(chip.props.children.props.children).toBe(chip.props.accessibilityLabel);
      expect(chip.props).toMatchObject({
        accessibilityRole: 'radio',
        'aria-checked': (index === 0) === own,
        accessibilityState: { checked: (index === 0) === own },
      });
    }
    chips[own ? 0 : 1]!.props.onPress();
    expect(onChange).not.toHaveBeenCalled();
    chips[own ? 1 : 0]!.props.onPress();
    chips[own ? 1 : 0]!.props.onPress();
    expect(onChange.mock.calls).toEqual([[!own]]);
  });
});
