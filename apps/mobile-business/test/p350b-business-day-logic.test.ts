import { describe, expect, it } from 'vitest';
import type { Calendar } from '../src/api';
import { isScheduleDate, staffOfDay, visitsOfDay } from '../src/day';

function visit(id: string, date: string, start: string, end: string) {
  return { id, date, start, end, time: '', status: 'confirmed' } as const;
}

function calendar(appointments: ReturnType<typeof visit>[], timezone = 'Europe/Warsaw') {
  return { location: { timezone }, appointments } as unknown as Calendar;
}

describe('salon day with no server clock labels', () => {
  it('splits consecutive visits by local start date even when all timestamps share a UTC date', () => {
    const schedule = calendar([
      visit('next', '2026-07-02', '2026-07-01T22:15Z', '2026-07-01T22:45Z'),
      visit('night', '2026-07-01', '2026-07-01T21:45Z', '2026-07-01T22:15Z'),
    ]);
    expect(visitsOfDay(schedule, '2026-07-01')).toMatchObject([
      { id: 'night', start: '23:45', end: '00:15' },
    ]);
    expect(visitsOfDay(schedule, '2026-07-02')).toMatchObject([
      { id: 'next', start: '00:15', end: '00:45' },
    ]);
  });

  it('shows both offsets across the Warsaw spring gap and plain times afterwards', () => {
    const date = '2026-03-29';
    const schedule = calendar([
      visit('after', date, '2026-03-29T01:15Z', '2026-03-29T01:45Z'),
      visit('jump', date, '2026-03-29T00:45Z', '2026-03-29T01:15Z'),
    ]);
    expect(visitsOfDay(schedule, date)).toMatchObject([
      { id: 'jump', start: '01:45 GMT+1', end: '03:15 GMT+2' },
      { id: 'after', start: '03:15', end: '03:45' },
    ]);
  });

  it('distinguishes equal start and end clocks across the half-hour rollback on Lord Howe Island', () => {
    const date = '2026-04-05';
    const schedule = calendar(
      [visit('rollback', date, '2026-04-04T14:45Z', '2026-04-04T15:15Z')],
      'Australia/Lord_Howe',
    );
    expect(visitsOfDay(schedule, date)).toMatchObject([
      { start: '01:45 GMT+11', end: '01:45 GMT+10:30' },
    ]);
  });

  it('returns an empty day when both lists are omitted', () => {
    const schedule = { location: { timezone: 'Europe/Warsaw' } } as Calendar;
    expect(visitsOfDay(schedule, '2026-03-29')).toEqual([]);
    expect(staffOfDay(schedule, '2026-03-29')).toEqual([]);
  });

  it('puts unreadable starts last without losing valid end times', () => {
    const date = '2026-07-01';
    const schedule = calendar([
      visit('broken', date, 'invalid', '2026-07-01T08:30Z'),
      visit('valid', date, '2026-07-01T07:00Z', '2026-07-01T07:30Z'),
    ]);
    expect(visitsOfDay(schedule, date)).toMatchObject([
      { id: 'valid', start: '09:00', end: '09:30' },
      { id: 'broken', start: '—', end: '10:30' },
    ]);
  });
});

describe('schedule date validation', () => {
  it.each([
    '0999-12-31',
    '9001-01-01',
    '2100-02-29',
    '2026-00-15',
    '2026-03-00',
    '2026-03-29T00:00Z',
  ])('rejects %s without normalizing it to another day', (date) =>
    expect(isScheduleDate(date)).toBe(false),
  );

  it.each(['1000-01-01', '2000-02-29', '9000-12-31'])('accepts %s', (date) => {
    expect(isScheduleDate(date)).toBe(true);
  });
});
