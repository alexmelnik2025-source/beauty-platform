import { expect, it } from 'vitest';
import {
  reportCount,
  reportDate,
  reportDates,
  reportPointTitle,
} from '../src/screens/reportLabels';

it.each(['', '2025-02-29', '2026-13', undefined])('rejects invalid report keys (%s)', (key) => {
  expect(reportDate(key!, 'en')).toBe('—');
  expect(reportPointTitle(key!, 'en')).toBe('—');
});

it('does not display incomplete, impossible or reversed periods', () => {
  expect(reportDates('2025-02-29', '2025-03-05', 'pl')).toBe('—');
  expect(reportDates('2026-01-01', '', 'uk')).toBe('—');
  expect(reportDates('2026-01-02', '2026-01-01', 'ru')).toBe('—');
});

it('keeps leap days, monthly points and both years across New Year', () => {
  expect(reportDate('2024-02-29', 'en')).toBe('29 Feb');
  expect(reportPointTitle('2024-02', 'en')).toBe('February 2024');
  expect(reportDates('2025-12-31', '2026-01-01', 'en')).toMatch(/2025.*2026/);
});

it.each([undefined, null, -1, 1.5, NaN])('does not label invalid visit counts (%s)', (count) => {
  expect(reportCount('ru', 'paid', count!)).toBe('—');
});

it('chooses visit forms for zero, teens and compound counts', () => {
  const counts = [0, 1, 2, 5, 11, 12, 13, 14, 21, 22];
  const forms = {
    pl: 'wizyt wizyta wizyty wizyt wizyt wizyt wizyt wizyt wizyt wizyty',
    en: 'visits visit visits visits visits visits visits visits visits visits',
    uk: 'візитів візит візити візитів візитів візитів візитів візитів візит візити',
    ru: 'визитов визит визита визитов визитов визитов визитов визитов визит визита',
  };
  for (const locale of ['pl', 'en', 'uk', 'ru'] as const) {
    const words = forms[locale].split(' ');
    expect(counts.map((n) => reportCount(locale, 'visits', n))).toEqual(
      counts.map((n, i) => n + ' ' + words[i]),
    );
  }
});
