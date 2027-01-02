import { Children, isValidElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { INTL_LOCALE, monthTitle } from '../src/day';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { MonthCalendar } from '../src/screens/MonthCalendar';

vi.mock('react-native', () => vi.importActual('react-native-web'));

type Cell = {
  children?: ReactNode;
  testID?: string;
  a11yLabel?: string;
  accessibilityLabel?: string;
  accessibilityLiveRegion?: string;
  accessibilityState?: { selected: boolean; disabled: boolean };
  onPress?: () => void;
  disabled?: boolean;
};

function children(node: Cell) {
  return Children.toArray(node.children).flatMap((element) =>
    isValidElement<Cell>(element) ? [element.props] : [],
  );
}

it.each(LOCALES)(
  'moves from Sunday in December to Monday in January and announces both years in %s',
  (locale) => {
    const t = DICTIONARIES[locale];
    const onMonth = vi.fn();
    const onPick = vi.fn();
    const from = '2028-12-31';
    const to = '2029-01-01';
    function render(month: string) {
      const [header, , ...weeks] = children(
        MonthCalendar({ month, from, to, min: from, locale, t, disabled: false, onMonth, onPick })
          .props,
      );
      const [previous, title, next] = children(header!);
      expect(title).toMatchObject({
        accessibilityLiveRegion: 'polite',
        children: monthTitle(month, locale),
      });
      expect(previous?.a11yLabel).toBe(t.day.previousMonth);
      expect(next?.a11yLabel).toBe(t.day.nextMonth);
      return { previous, next, days: weeks.flatMap(children) };
    }
    const december = render('2028-12-01');
    expect(december.previous?.disabled).toBe(true);
    expect(december.next?.disabled).toBe(false);
    december.next?.onPress?.();
    expect(onMonth).toHaveBeenCalledWith(to);
    const january = render(to);
    expect(january.previous?.disabled).toBe(false);
    january.previous?.onPress?.();
    expect(onMonth).toHaveBeenLastCalledWith('2028-12-01');
    const label = new Intl.DateTimeFormat(INTL_LOCALE[locale], {
      timeZone: 'UTC',
      dateStyle: 'full',
    });
    for (const [cell, date] of [
      [december.days.at(-1), from],
      [january.days[0], to],
    ] as const) {
      expect(cell).toMatchObject({
        testID: 'pick-' + date,
        accessibilityState: { selected: true, disabled: false },
        // Finnish says "on Thursday" when the weekday stands before a date.
        accessibilityLabel: label
          .format(new Date(date))
          .replace(/^\p{L}+/u, locale === 'fi' ? '$&na' : '$&'),
      });
      cell?.onPress?.();
      expect(onPick).toHaveBeenLastCalledWith(date);
    }
    expect(december.days.at(-2)?.accessibilityState).toEqual({ selected: false, disabled: true });
    expect(january.days[1]?.accessibilityState).toEqual({ selected: false, disabled: false });
  },
);
