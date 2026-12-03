import type { Locale } from '../api';

/** The unit can change with both the number and its grammatical case in the sentence. */
export function dayCount(
  locale: Locale,
  template: string,
  units: { other: string; one?: string; few?: string },
) {
  const withUnit = (unit = units.other) => template.replace('{days}', `{days} ${unit}`);
  return {
    locale,
    one: withUnit(units.one),
    few: withUnit(units.few),
    other: withUnit(),
  };
}

export type DayCount = ReturnType<typeof dayCount>;
