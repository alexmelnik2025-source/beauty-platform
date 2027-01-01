import { expect, it } from 'vitest';
import {
  isReportRange,
  monthWeeks,
  periodDate,
  pickReportDay,
  reportYears,
  wholeYear,
  yearRange,
} from '../src/reportCalendar';

it('starts a new period once both days are chosen', () => {
  const draft = { from: '2026-12-07', to: '2026-12-20' };
  expect(pickReportDay(draft, null, '2026-12-10')).toEqual({
    draft: { from: '2026-12-10', to: null },
    active: 'to',
  });
});

it('accepts 1 to 366 days', () => {
  expect(isReportRange({ from: '2026-12-07', to: '2026-12-07' })).toBe(true);
  expect(isReportRange({ from: '2026-01-01', to: '2027-01-01' })).toBe(true);
  expect(isReportRange({ from: '2026-01-01', to: '2027-01-02' })).toBe(false);
  expect(isReportRange({ from: '2026-12-07', to: null })).toBe(false);
});

it('writes the year only where it is needed', () => {
  expect(periodDate('2026-12-07', '2026-12-20', '2026-12-31', 'ru')).toBe('7 декабря');
  expect(periodDate('2026-12-07', '2026-12-20', '2027-01-01', 'pl')).toBe('7 grudnia 2026');
  expect(periodDate('2027-01-05', '2026-12-20', '2027-01-06', 'en')).toBe('5 January 2027');
});

it('has every week of a month, Monday first', () => {
  expect(monthWeeks('2026-12-01')).toEqual([
    '2026-11-30',
    '2026-12-07',
    '2026-12-14',
    '2026-12-21',
    '2026-12-28',
  ]);
  expect(monthWeeks('2027-02-01')).toHaveLength(4);
  expect(monthWeeks('2027-05-01')).toHaveLength(6);
});

it('counts the years from the salon’s own date', () => {
  const since = '2025-12-31T23:30:00Z';
  expect(reportYears('2027-01-01', since, 'Europe/Warsaw')).toEqual([2027, 2026]);
  expect(reportYears('2027-01-01', since, 'America/New_York')).toEqual([2027, 2026, 2025]);
  expect(reportYears('2027-01-01', null, 'Europe/Warsaw')).toEqual([2027]);
  expect(reportYears('2027-01-01', 'broken', 'Europe/Warsaw')).toEqual([2027]);
});

it('takes this year up to today and an earlier one whole', () => {
  expect(yearRange(2027, '2027-03-04')).toEqual({ from: '2027-01-01', to: '2027-03-04' });
  expect(yearRange(2026, '2027-03-04')).toEqual({ from: '2026-01-01', to: '2026-12-31' });
  expect(wholeYear('2026-01-01', '2026-12-31')).toBe('2026');
  expect(wholeYear('2027-01-01', '2027-03-04')).toBeNull();
  expect(wholeYear('2025-01-01', '2026-12-31')).toBeNull();
});
