import { describe, expect, it } from 'vitest';
import type { Calendar } from '../src/api';
import { dayLabel } from '../src/day';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { newClientFrom, shortPrice, slotShortage, timesNear } from '../src/newVisit';

const date = '2026-12-15';
const at = (time: string) => `${date}T${time}:00+01:00`;
const calendar = {
  location: { timezone: 'Europe/Warsaw' },
  staff: [
    {
      id: 'nazar',
      days: [
        {
          date,
          intervals: [
            { start: '10:00', end: '13:00' },
            { start: '14:00', end: '19:00' },
          ],
        },
      ],
    },
  ],
  appointments: [
    {
      id: 'v',
      staff: { id: 'nazar' },
      service: { name: 'Cut' },
      status: 'confirmed',
      start: at('16:00'),
      end: at('16:30'),
      blockedUntil: at('16:40'),
    },
    {
      id: 'gone',
      staff: { id: 'nazar' },
      service: { name: 'Cut' },
      status: 'cancelled',
      start: at('17:00'),
      end: at('17:30'),
      blockedUntil: at('17:30'),
    },
  ],
  blocks: [{ id: 'b', staffId: null, start: at('11:00'), end: at('11:30') }],
  timeOff: [],
} as unknown as Calendar;
const short = (time: string, minutes: number, staffId = 'nazar') =>
  slotShortage(calendar, staffId, date, time, minutes);

describe('why a service does not fit at the held time', () => {
  it('counts the minutes missing before the end of the day', () => {
    expect(short('18:00', 80)).toEqual({ missing: 20, until: '19:00', endOfShift: true });
  });
  it('stops at the next visit, block or break', () => {
    expect(short('15:30', 60)).toEqual({ missing: 30, until: '16:00', endOfShift: false });
    expect(short('10:30', 45)).toEqual({ missing: 15, until: '11:00', endOfShift: false });
    expect(short('12:30', 60)).toEqual({ missing: 30, until: '13:00', endOfShift: false });
  });
  it('gives no number when the length is not the reason', () => {
    expect(short('17:00', 80)).toBeNull(); // the cancelled visit leaves the time free
    expect(short('16:35', 30)).toBeNull(); // cleaning after a visit
    expect(short('20:00', 30)).toBeNull();
    expect(short('18:00', 80, 'other')).toBeNull();
  });
});

it('offers the two closest earlier times, or later ones when nothing is earlier', () => {
  const times = ['13:00', '17:15', '17:30', '18:15', '18:30', '18:45'].map((time) => ({ time }));
  const near = (wanted: string) => {
    const { earlier, times: list } = timesNear(times, wanted);
    return [earlier, ...list.map((slot) => slot.time)];
  };
  expect(near('18:00')).toEqual([true, '17:15', '17:30']);
  expect(near('14:00')).toEqual([true, '13:00']);
  expect(near('12:00')).toEqual([false, '13:00', '17:15']);
  expect(timesNear([], '12:00').times).toEqual([]);
});

it('starts the new client with what was typed in the search', () => {
  expect(newClientFrom(' Marek ')).toEqual({ name: 'Marek' });
  expect(newClientFrom('+48 600-100-200')).toEqual({ phone: '+48 600-100-200' });
  expect(newClientFrom('a@b.pl')).toEqual({ email: 'a@b.pl' });
});

it('writes the day and the price on one line', () => {
  expect(dayLabel(date, 'ru')).toBe('Вт, 15 декабря');
  expect(dayLabel(date, 'pl')).toBe('Wt., 15 grudnia');
  for (const locale of LOCALES)
    expect(shortPrice(12000, 'PLN', locale).replace(/\s/g, ' ')).toBe('120 zł');
  expect(shortPrice(1250, 'PLN', 'ru').replace(/\s/g, ' ')).toBe('12,50 zł');
  expect(shortPrice(2000, 'EUR', 'en')).toBe('€20');
});

it.each(LOCALES)('keeps the placeholders of the reason in %s', (locale) => {
  const n = DICTIONARIES[locale].newVisit;
  for (const key of ['{count}', '{name}', '{time}']) expect(n.shortShift).toContain(key);
  for (const key of ['{count}', '{time}']) expect(n.shortGap).toContain(key);
  expect(n.slotBusy).toContain('{time}');
});
