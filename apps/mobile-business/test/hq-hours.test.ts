import { describe, expect, it } from 'vitest';
import type { WorkingHours } from '../src/api';
import { matchesTimeOff, timeOffRange, weekInputs, weeklyBody } from '../src/hours';

const noHours: WorkingHours = { timezone: 'Europe/Warsaw', weekly: [], overrides: [] };

describe('weekly shifts', () => {
  it('keeps seven editable days for a specialist without hours and sends no shifts', () => {
    const inputs = weekInputs(noHours);
    expect(inputs).toEqual({ 1: '', 2: '', 3: '', 4: '', 5: '', 6: '', 7: '' });
    expect(weeklyBody(inputs)).toEqual({ ok: true, days: [] });
  });

  it('requires a night shift to be split at midnight, including Sunday into Monday', () => {
    expect(weeklyBody({ 7: '22–06' })).toEqual({ ok: false, weekday: 7 });
    expect(weeklyBody({ 7: '22–24', 1: '00–06' })).toEqual({
      ok: true,
      days: [
        { weekday: 1, intervals: [{ start: '00:00', end: '06:00' }] },
        { weekday: 7, intervals: [{ start: '22:00', end: '24:00' }] },
      ],
    });
  });

  it('identifies the first overlapping day even when its intervals are entered out of order', () => {
    const draft = { 3: '12–18, 08–12', 5: '16–19, 08–16:01', 6: '23–02' };
    expect(weeklyBody(draft)).toEqual({ ok: false, weekday: 5 });
    expect(weeklyBody({ ...draft, 5: '16–19, 08–16' })).toEqual({ ok: false, weekday: 6 });
  });
});

describe('time off', () => {
  const holiday = { from: '2026-03-28', to: '2026-03-30', part: null, note: 'Urlop' };
  it('includes the last local day of leave across the clock change, even without working hours', () => {
    expect(timeOffRange(noHours, holiday)).toEqual({
      ok: true,
      range: {
        start: '2026-03-28T00:00',
        end: '2026-03-31T00:00',
      },
    });
    expect(timeOffRange(noHours, { ...holiday, to: '2026-03-27' })).toEqual({
      ok: false,
      problem: 'badRange',
    });
    expect(timeOffRange(noHours, { ...holiday, part: '10–11' })).toEqual({
      ok: false,
      problem: 'outside',
    });
  });

  it('checks a break in the salon time zone on both clock changes', () => {
    const weekly = [{ weekday: 7, intervals: [{ start: '00:00', end: '06:00' }] }];
    const hours = { ...noHours, weekly };
    const spring = { ...holiday, from: '2026-03-29', part: '02:30–03:30' };
    expect(timeOffRange(hours, spring)).toEqual({ ok: false, problem: 'invalid' });
    expect(timeOffRange({ ...hours, timezone: 'America/New_York' }, spring)).toEqual({
      ok: true,
      range: { start: '2026-03-29T02:30', end: '2026-03-29T03:30' },
    });
    const autumn = { ...spring, from: '2026-10-25' };
    expect(timeOffRange(hours, autumn)).toEqual({
      ok: true,
      range: { start: '2026-10-25T02:30', end: '2026-10-25T03:30' },
    });
    expect(
      timeOffRange({ ...hours, overrides: [{ date: autumn.from, intervals: [] }] }, autumn),
    ).toEqual({
      ok: false,
      problem: 'outside',
    });
  });

  it('recognises a retried absence only when both local endpoints and the note match', () => {
    const body = { start: '2026-03-28T00:00', end: '2026-03-31T00:00' };
    const saved = { ...body, note: null };
    expect(matchesTimeOff(saved, body)).toBe(true);
    expect(matchesTimeOff({ ...saved, note: 'Urlop' }, { ...body, note: 'Urlop' })).toBe(true);
    expect(matchesTimeOff(saved, { ...body, note: 'Urlop' })).toBe(false);
    expect(matchesTimeOff(saved, { ...body, start: '2026-03-29T00:00' })).toBe(false);
    expect(matchesTimeOff(saved, { ...body, end: '2026-03-30T00:00' })).toBe(false);
  });
});
