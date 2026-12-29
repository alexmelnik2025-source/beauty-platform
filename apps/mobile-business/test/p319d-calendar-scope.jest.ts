import { describe, expect, it, jest } from '@jest/globals';
import { Children, type ComponentProps, type ReactElement } from 'react';
import { DICTIONARIES } from '../src/i18n';
import { CalendarScope } from '../src/screens/CalendarScope';
import { ClientFiltersSheet, FilterChip } from '../src/screens/ClientFiltersSheet';
import { Pressable } from '../src/ui';

jest.mock('react-native', () => jest.requireActual('react-native-web'));

// Keep the sheet state across shallow renders. The parent supplies the saved scope.
let mockOpen: boolean | undefined;
jest.mock('react', () => ({
  ...jest.requireActual<typeof import('react')>('react'),
  useState: (initial: boolean) => [
    mockOpen ?? initial,
    (next: boolean) => {
      mockOpen = next;
    },
  ],
}));

type Trigger = ReactElement<{
  onPress: () => void;
  children: ReactElement<{ children: string[] }>;
}>;
type Sheet = ReactElement<ComponentProps<typeof ClientFiltersSheet>>;
type Option = ReactElement<ComponentProps<typeof FilterChip>>;

describe.each(['pl', 'en', 'uk', 'ru'] as const)('CalendarScope (%s)', (locale) => {
  const t = DICTIONARIES[locale];
  const { calendar, allStaff, myCalendar } = t.navigation;

  it('has distinct choices and complete spoken labels', () => {
    for (const word of [calendar, allStaff, myCalendar, t.visit.close]) {
      expect(word).toMatch(/\S/);
    }
    expect(allStaff).not.toBe(myCalendar);
  });

  it.each([false, true])('dismisses without saving and switches once from own=%s', (own) => {
    mockOpen = undefined;
    const onChange = jest.fn<(value: boolean) => void>();
    function render(value: boolean, expanded: boolean) {
      const tree = CalendarScope({ t, own: value, onChange });
      const [button, sheet] = Children.toArray(tree.props.children) as [Trigger, Sheet?];
      expect(button.type).toBe(Pressable);
      const label = value ? myCalendar : allStaff;
      expect(button.props).toMatchObject({
        accessibilityRole: 'button',
        accessibilityLabel: calendar + ': ' + label,
        'aria-expanded': expanded,
      });
      const text = button.props.children as ReactElement<{ children: string[] }>;
      expect(Children.toArray(text.props.children).join('')).toContain(label);
      if (!expanded) expect(sheet).toBeUndefined();
      return { button, sheet };
    }
    function open(value: boolean) {
      render(value, false).button.props.onPress!();
      const { sheet } = render(value, true);
      expect(sheet?.type).toBe(ClientFiltersSheet);
      expect(sheet!.props).toMatchObject({ title: calendar, closeLabel: t.visit.close });
      const options = Children.toArray(sheet!.props.children) as Option[];
      expect(options).toHaveLength(2);
      for (const [index, option] of options.entries()) {
        expect(option.type).toBe(FilterChip);
        expect(option.props).toMatchObject({
          role: 'radio',
          label: index ? myCalendar : allStaff,
          checked: Boolean(index) === value,
        });
      }
      return {
        close: sheet!.props.onClose,
        select: (next: boolean) => options[Number(next)]!.props.onPress(),
      };
    }

    open(own).close();
    open(own).select(own);
    expect(onChange).not.toHaveBeenCalled();
    open(own).select(!own);
    expect(onChange).toHaveBeenCalledWith(!own);
    open(!own).close();
    render(!own, false);
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});
