import { describe, expect, it } from 'vitest';
import {
  beforeText,
  beforeVisitText,
  countText,
  deadlineExample,
  horizonExample,
  leadExample,
  ruleUnit,
  stepExample,
  typedDays,
  typedMinutes,
} from '../src/bookingRules';
import { DICTIONARIES, LOCALES } from '../src/i18n';

const pl = DICTIONARIES.pl.settings.rules;
const ru = DICTIONARIES.ru.settings.rules;

describe('the value of a rule', () => {
  it('uses the largest whole unit', () => {
    expect([30, 60, 90, 120, 1440, 2880].map(ruleUnit)).toEqual([
      { n: 30, unit: 'minute' },
      { n: 1, unit: 'hour' },
      { n: 90, unit: 'minute' },
      { n: 2, unit: 'hour' },
      { n: 1, unit: 'day' },
      { n: 2, unit: 'day' },
    ]);
  });

  it('declines the units', () => {
    expect([1, 2, 5, 21, 22].map((n) => countText(n, 'hour', 'ru'))).toEqual([
      '1 час',
      '2 часа',
      '5 часов',
      '21 час',
      '22 часа',
    ]);
    expect([1, 2, 5, 22].map((n) => countText(n, 'hour', 'pl'))).toEqual([
      '1 godzinę',
      '2 godziny',
      '5 godzin',
      '22 godziny',
    ]);
    expect([1, 3, 30].map((n) => countText(n, 'day', 'uk'))).toEqual([
      '1 день',
      '3 дні',
      '30 днів',
    ]);
    expect([1, 2].map((n) => countText(n, 'day', 'en'))).toEqual(['1 day', '2 days']);
  });

  it.each(LOCALES)('always says something, zero included (%s)', (locale) => {
    const w = DICTIONARIES[locale].settings.rules;
    for (const minutes of [0, 15, 60, 1440, 10080])
      for (const text of [
        beforeText(minutes, w, locale),
        beforeVisitText(minutes, w, locale),
        leadExample(minutes, w, locale),
        deadlineExample(minutes, w, locale),
      ]) {
        expect(text).toBeTruthy();
        expect(text).not.toMatch(/[{}]|undefined|NaN/);
      }
  });
});

describe('the examples', () => {
  it('count back from a visit at 15:00, over midnight too', () => {
    const last = (minutes: number) => leadExample(minutes, ru, 'ru');
    expect(last(60)).toContain('14:00');
    expect(last(90)).toContain('13:30');
    expect(last(900)).toContain('00:00');
    expect(last(960)).toContain('23:00');
    expect(last(1440)).toContain('15:00');
    expect(last(4320)).toMatch(/15:00.*3 дня/);
  });

  it('give the last open day from today in the salon', () => {
    expect(horizonExample(30, '2027-01-15', ru, 'ru')).toContain('14 февраля');
    expect(horizonExample(16, '2027-01-15', ru, 'ru')).toContain('31 января');
    expect(horizonExample(30, '2027-01-15', pl, 'pl')).toContain('14 lutego');
    // Another year is named, the current one is not.
    expect(horizonExample(30, '2027-01-15', pl, 'pl')).not.toContain('2027');
    expect(horizonExample(30, '2027-12-15', pl, 'pl')).toContain('14 stycznia 2028');
  });

  it('show three start times', () => {
    expect([5, 15, 30, 60].map(stepExample)).toEqual([
      '10:00, 10:05, 10:10…',
      '10:00, 10:15, 10:30…',
      '10:00, 10:30, 11:00…',
      '10:00, 11:00, 12:00…',
    ]);
  });
});

it('accepts only whole numbers inside the limits for an own value', () => {
  expect(typedMinutes(' 3 ', 'day')).toBe(4320);
  expect(typedMinutes('0', 'hour')).toBe(0);
  expect(typedMinutes('7', 'day')).toBe(10080);
  for (const text of ['', '8', '-1', '1,5', '1.5', 'x'])
    expect(typedMinutes(text, 'day')).toBeNull();
  expect(typedDays('365')).toBe(365);
  for (const text of ['', '0', '366', '1.5', '-3']) expect(typedDays(text)).toBeNull();
});
