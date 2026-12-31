import { describe, expect, it } from 'vitest';
import {
  reportCount,
  reportDate,
  reportDates,
  reportLabels,
  reportPointTitle,
} from '../src/screens/reportLabels';

describe.each([
  ['pl', '1 marca', 'Niedziela', 'Marzec', '0 wizyt', 'Brak danych w tym okresie.'],
  ['en', '1 March', 'Sunday', 'March', '0 visits', 'No data for this period.'],
  ['uk', '1 березня', 'Неділя', 'Березень', '0 візитів', 'За цей період немає даних.'],
  ['ru', '1 марта', 'Воскресенье', 'Март', '0 визитов', 'За этот период данных нет.'],
] as const)('report labels in %s', (locale, day, weekday, month, zero, empty) => {
  const date = '2026-03-01';

  it('distinguishes an empty period from zero visits', () => {
    expect(reportLabels[locale].empty).toBe(empty);
    expect(reportCount(locale, 'visits', 0)).toBe(zero);
  });

  it.each(['', ' ', 'unknown', 'empty', 'constructor'])('rejects count key "%s"', (key) => {
    // @ts-expect-error Simulate an unsupported key at runtime.
    expect(reportCount(locale, key, 0)).toBe('—');
  });

  it.each([null, undefined, '', '0', NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])(
    'does not coerce missing or invalid counts (%s)',
    (count) => {
      // @ts-expect-error Runtime data may contain non-numeric values.
      expect(reportCount(locale, 'staff', count)).toBe('—');
    },
  );

  it('localizes a single day and distinguishes it from its month on the chart', () => {
    expect(reportDates(date, date, locale)).toBe(day);
    expect(reportPointTitle(date, locale)).toContain(weekday);
    expect(reportPointTitle(date, locale)).toContain(day);
    expect(reportPointTitle('2026-03', locale)).toContain(month + ' 2026');
    expect(reportDate(date, locale)).toMatch(/^1 .+[^.]$/);
    expect(reportDate('2026-03', locale, true)).toMatch(/^\D+2026/);
  });

  it.each(['', ' ', 'unknown', '2026-00', '2026-02-29', '2026-03-01T00:00:00Z'])(
    'uses a dash for invalid chart keys and period endpoints ("%s")',
    (key) => {
      expect(reportDate(key, locale)).toBe('—');
      expect(reportDate(key, locale, true)).toBe('—');
      expect(reportPointTitle(key, locale)).toBe('—');
      expect(reportDates(key, date, locale)).toBe('—');
      expect(reportDates(date, key, locale)).toBe('—');
    },
  );

  it('rejects month-only endpoints even when they are valid chart keys', () => {
    expect(reportDates('2026-02', date, locale)).toBe('—');
    expect(reportDates(date, '2026-04', locale)).toBe('—');
  });
});
