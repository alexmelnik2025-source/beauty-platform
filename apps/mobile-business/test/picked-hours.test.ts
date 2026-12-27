import { describe, expect, it } from 'vitest';
import { dateRange, monthTitle } from '../src/day';
import {
  addBreak,
  joinDay,
  likeMonday,
  pickDate,
  splitDay,
  weeklyBody,
  type TimeOffDraft,
} from '../src/hours';

describe('a day as from, to and breaks', () => {
  it('reads and writes the same hours', () => {
    for (const text of ['09:00–20:00', '09:00–14:00, 15:00–20:00', '09:00–14:00, 14:00–20:00']) {
      expect(joinDay(splitDay(text)!)).toBe(text);
    }
    expect(splitDay('09:00–14:00, 15:00–20:00')).toEqual({
      start: '09:00',
      end: '20:00',
      breaks: [{ start: '14:00', end: '15:00' }],
    });
    expect(splitDay('')).toBeNull();
    expect(splitDay('9-')).toBeNull();
    // Typed in an older version and kept as a draft.
    expect(splitDay('9-14')).toMatchObject({ start: '09:00', end: '14:00' });
  });

  it('keeps hours in the wrong order to be corrected, and never sends them', () => {
    for (const [start, end] of [
      ['21:00', '20:00'],
      ['14:30', '20:00'],
      ['09:00', '14:30'],
    ] as const) {
      const breaks = [{ start: '14:00', end: '15:00' }];
      const text = joinDay({ start, end, breaks });
      expect(splitDay(text)).toEqual({ start, end, breaks });
      expect(weeklyBody({ 1: text })).toEqual({ ok: false, weekday: 1 });
    }
  });

  it('adds a break only where it fits', () => {
    expect(addBreak('09:00–20:00', { start: '13:00', end: '13:30' })).toBe(
      '09:00–13:00, 13:30–20:00',
    );
    expect(addBreak('09:00–13:00, 13:30–20:00', { start: '10:00', end: '10:15' })).toBe(
      '09:00–10:00, 10:15–13:00, 13:30–20:00',
    );
    for (const [start, end] of [
      ['08:00', '10:00'],
      ['19:00', '21:00'],
      ['09:00', '10:00'],
      ['14:00', '14:00'],
      ['15:00', '14:00'],
    ] as const)
      expect(addBreak('09:00–20:00', { start, end })).toBeNull();
    expect(addBreak('09:00–13:00, 14:00–20:00', { start: '13:30', end: '15:00' })).toBeNull();
    expect(addBreak('', { start: '13:00', end: '14:00' })).toBeNull();
  });
});

describe('"like Monday"', () => {
  it('copies from and to, opens no day off and keeps each day’s breaks', () => {
    const week = {
      1: '10:00–13:00, 14:00–18:00',
      2: '09:00–20:00',
      3: '09:00–15:00, 16:00–20:00',
      4: '',
      5: '08:00–12:00',
      6: '',
      7: '',
    };
    expect(likeMonday(week)).toEqual({
      ...week,
      2: '10:00–18:00',
      3: '10:00–15:00, 16:00–18:00',
      5: '10:00–18:00',
    });
  });

  it('does nothing when Monday is off, and shows a break that no longer fits', () => {
    const off = { 1: '', 2: '09:00–20:00' };
    expect(likeMonday(off)).toEqual(off);
    const next = likeMonday({ 1: '09:00–14:00', 2: '09:00–15:00, 16:00–20:00' });
    expect(splitDay(next[2]!)!.breaks).toEqual([{ start: '15:00', end: '16:00' }]);
    expect(weeklyBody(next)).toEqual({ ok: false, weekday: 2 });
  });
});

it('picks a period with two taps, one day for a part of it', () => {
  const start: TimeOffDraft = {
    from: '2027-01-02',
    to: '2027-01-02',
    part: null,
    note: 'urlop',
    picked: false,
  };
  const first = pickDate(start, '2027-01-11');
  expect(first).toMatchObject({ from: '2027-01-11', to: '2027-01-11', picked: true });
  const period = pickDate(first, '2027-01-15');
  expect(period).toMatchObject({ from: '2027-01-11', to: '2027-01-15', note: 'urlop' });
  expect(pickDate(period, '2027-01-20')).toMatchObject({ from: '2027-01-20', to: '2027-01-20' });
  expect(pickDate(first, '2027-01-05')).toMatchObject({ from: '2027-01-05', to: '2027-01-05' });
  expect(pickDate({ ...first, part: '12:00–15:00' }, '2027-01-15')).toMatchObject({
    from: '2027-01-15',
    to: '2027-01-15',
  });
});

it('writes the month and the picked days in words', () => {
  expect(monthTitle('2027-01-01', 'ru')).toBe('Январь 2027');
  expect(monthTitle('2027-01-01', 'pl')).toBe('Styczeń 2027');
  expect(dateRange('2027-01-11', '2027-01-15', 'ru')).toBe('11–15 января');
  expect(dateRange('2027-01-11', '2027-01-11', 'pl')).toBe('11 stycznia');
  expect(dateRange('2027-01-30', '2027-02-02', 'pl')).toBe('30 stycznia – 2 lutego');
});
