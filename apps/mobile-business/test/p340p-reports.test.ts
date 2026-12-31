import { expect, it, vi } from 'vitest';
import { shortDay, starsText, reportDays, reportPointInRange } from '../src/reports';

it('does not normalize invalid or reversed report dates into a duration', () => {
  expect(reportDays('2027-02-29', '2027-03-01')).toBe(0);
  expect(reportDays('2028-03-02', '2028-02-29')).toBe(0);
  expect(reportDays('', '2028-03-01')).toBe(0);
  expect(reportDays('2028-02-29', '2028-03-01')).toBe(2);
});

it('reuses formatters across rows without mixing locales', () => {
  const numbers = vi.spyOn(Intl, 'NumberFormat');
  const dates = vi.spyOn(Intl, 'DateTimeFormat');
  try {
    for (let i = 0; i < 100; i++) {
      expect(starsText(4.5, 'pl')).toBe('4,5');
      expect(starsText(4.5, 'en')).toBe('4.5');
      expect(shortDay('2028-01-03', 'pl')).toMatch(/pon/);
      expect(shortDay('2028-01-03', 'en')).toMatch(/Mon/);
    }
    expect(numbers.mock.calls.length).toBeLessThanOrEqual(2);
    expect(dates.mock.calls.length).toBeLessThanOrEqual(2);
  } finally {
    vi.restoreAllMocks();
  }
});

it('checks partial months across New Year and rejects malformed chart keys', () => {
  const valid = (key: string) => reportPointInRange(key, '2027-12-31', '2028-03-01', true);
  expect(valid('2027-12')).toBe(true);
  expect(valid('2028-03')).toBe(true);
  expect(valid('2027-13')).toBe(false);
  expect(valid('2028-04')).toBe(false);
  expect(valid('2028-01-01')).toBe(false);
  expect(reportPointInRange('2028-02-29', '2028-02-29', '2028-02-29', false)).toBe(true);
  expect(shortDay('2027-02-29', 'pl')).toBe('—');
});
