import { afterEach, expect, it, vi } from 'vitest';
import { addDays, ClientApi, todayIn, type Slot } from '../src/api';
import {
  birthdayFields,
  birthdayFromFields,
  birthdayText,
  knownBirthday,
  rememberBirthday,
} from '../src/birthday';
import { BOOKING_DAYS } from '../src/booking';
import { dayChip, formatDay, nearestText, slotsByDay } from '../src/format';
import { DICTIONARIES } from '../src/i18n';
import { visitRows } from '../src/screens/visitRows';

const midnight = Date.parse('2027-01-01T00:00:00+01:00');
const december: Slot = {
  date: '2026-12-31',
  time: '23:30',
  start: '2026-12-31T22:30:00Z',
  staffIds: ['a'],
  discountPercent: null,
};
const january: Slot = {
  ...december,
  date: '2027-01-01',
  time: '00:30',
  start: '2026-12-31T23:30:00Z',
};

afterEach(() => {
  vi.useRealTimers();
});

it('offers January 1 as tomorrow on December 31 and holds the original UTC instant', async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ slots: [december, january], durationMinutes: 30 }))
    .mockResolvedValueOnce(Response.json({ holdId: 'h' }));
  const api = new ClientApi('', { get: vi.fn(), set: vi.fn() }, fetcher);
  const from = todayIn('Europe/Warsaw', new Date('2026-12-31T20:00:00Z'));
  const { slots } = await api.availability('studio', {
    serviceId: 'cut',
    from,
    to: addDays(from, BOOKING_DAYS - 1),
  });
  const params = new URL(String(fetcher.mock.calls[0]![0]), 'https://example.test').searchParams;
  expect(params.get('from')).toBe('2026-12-31');
  expect(params.get('to')).toBe('2027-01-20');
  const days = slotsByDay(slots);
  expect(days.map((d) => d.date)).toEqual(['2026-12-31', '2027-01-01']);
  const next = days[1]!.slots[0]!;
  expect(dayChip(next.date, 'en')).toEqual({ weekday: 'Fri', day: '1' });
  expect(
    nearestText(next, { today: from, tomorrow: addDays(from, 1) }, DICTIONARIES.pl.book, 'pl'),
  ).toBe('Jutro wolne od 00:30');
  await api.hold('studio', { serviceId: 'cut', start: next.start });
  expect(JSON.parse(String(fetcher.mock.calls[1]![1]?.body))).toMatchObject({
    start: '2026-12-31T23:30:00Z',
  });
  expect(todayIn('Europe/Warsaw', new Date(midnight))).toBe('2027-01-01');
});

it('keeps one heading per salon day across the My Visits page boundary in both list orders', () => {
  const visits = [december, january, { ...january, time: '01:30', start: '2027-01-01T00:30:00Z' }];
  const rows = visitRows(visits, 3);
  expect(rows.slice(0, 2)).toEqual(visitRows(visits, 2));
  expect(
    rows.map(({ visit, startsDay }) => [
      startsDay ? formatDay(visit.date, 'pl') : null,
      visit.time,
    ]),
  ).toEqual([
    ['czwartek, 31 grudnia', '23:30'],
    ['piątek, 1 stycznia', '00:30'],
    [null, '01:30'],
  ]);
  expect(
    visitRows([...visits].reverse(), 3).map(({ visit, startsDay }) => [visit.time, startsDay]),
  ).toEqual([
    ['01:30', true],
    ['00:30', false],
    ['23:30', true],
  ]);
});

it('reopens a January 1 birthday saved on December 31 without adding a year', () => {
  vi.useFakeTimers().setSystemTime(midnight - 1);
  const result = birthdayFromFields('1', '01');
  expect(result).toEqual({ birthday: '01-01' });
  if ('problem' in result) throw new Error(result.problem);
  const person = { id: 'p342k', birthday: '12-31' };
  // The row shows the profile's date before the client can change it.
  expect(knownBirthday(person)).toBe('12-31');
  rememberBirthday(person.id, result.birthday);
  vi.advanceTimersByTime(1);
  const saved = knownBirthday(person);
  expect(birthdayFields(saved)).toEqual({ day: '1', month: '1' });
  expect(birthdayText(saved, 'pl')).toBe('1 stycznia');
  expect(birthdayText(saved, 'ru')).toBe('1 января');
});
