import { expect, it, vi } from 'vitest';
import { birthdayText, dateIn } from '../src/clients';
import { reportDate } from '../src/screens/reportLabels';

it('reuses date formats across 500 client rows without caching today or the salon zone', () => {
  using formats = vi.spyOn(Intl, 'DateTimeFormat');
  const now = new Date('2026-12-30T23:30:00Z');
  for (let i = 0; i < 500; i++) {
    expect(dateIn(now.toISOString(), 'Europe/Warsaw', 'en')).toBe('31/12/2026');
    expect(birthdayText('02-29', 'en', 'today', 'Europe/Warsaw', now)).toBe('29 February');
  }
  expect(formats.mock.calls.length).toBeLessThanOrEqual(3);
  expect(birthdayText('12-31', 'en', 'today', 'Europe/Warsaw', now)).toBe('today');
  expect(birthdayText('12-31', 'en', 'today', 'Europe/Warsaw', new Date('2027-01-01'))).toBe(
    '31 December',
  );
  expect(dateIn(now.toISOString(), 'America/New_York', 'en')).toBe('30/12/2026');
  expect(birthdayText('12-31', 'pl', 'dziś', 'America/New_York', now)).toBe('31 grudnia');
});

it('shares a format across a monthly chart while keeping month, year and language distinct', () => {
  using formats = vi.spyOn(Intl, 'DateTimeFormat');
  for (let day = 1; day <= 31; day++) {
    expect(reportDate('2026-12-' + String(day).padStart(2, '0'), 'en')).toBe(day + ' Dec');
  }
  expect(formats.mock.calls.length).toBeLessThanOrEqual(1);
  expect(reportDate('2026-12', 'en', true)).toBe('Dec 2026');
  expect(reportDate('2026-12-31', 'en', true)).toBe('31 Dec 2026');
  expect(reportDate('2026-12-31', 'pl')).toBe('31 gru');
});
