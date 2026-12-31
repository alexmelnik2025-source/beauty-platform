import { afterEach, expect, it, vi } from 'vitest';
import { ApiError, BusinessApi, type WorkingHours } from '../src/api';
import { monthWeeks } from '../src/calendarLoad';
import { todayIn } from '../src/day';
import { readDayReport } from '../src/dayReport';
import { scheduledBreak } from '../src/hours';
import { reportDays, reportGranularity, reportRange } from '../src/reports';
import { monthStart, weekStart } from '../src/week';

const zone = 'Europe/Warsaw';
const december = '2026-12-31';
const january = '2027-01-01';
const salon = { orgId: 'o', locationId: 'l', role: 'owner', currency: 'PLN' };

afterEach(() => {
  vi.useRealTimers();
});

it('shares ISO week 53 between both month grids and starts week 1 on January 4', () => {
  const monday = '2026-12-28';
  const days = [monday, '2026-12-29', '2026-12-30', december, january, '2027-01-02', '2027-01-03'];
  for (const date of days) expect(weekStart(date)).toBe(monday);
  expect(weekStart('2027-01-04')).toBe('2027-01-04');
  expect(monthWeeks(monthStart(december)).at(-1)).toBe(monday);
  expect(monthStart(december, 1)).toBe(january);
  expect(monthWeeks(january)).toEqual([
    monday,
    '2027-01-04',
    '2027-01-11',
    '2027-01-18',
    '2027-01-25',
  ]);
});

it('keeps December and January reports adjacent and includes both ends of a custom period', () => {
  const dec = reportRange('lastMonth', january);
  const jan = reportRange('thisMonth', '2027-01-31');
  expect(dec).toEqual({ from: '2026-12-01', to: december });
  expect(reportRange('thisMonth', december)).toEqual(dec);
  expect(reportRange('thisMonth', january)).toEqual({ from: january, to: january });
  expect(jan).toEqual({ from: january, to: '2027-01-31' });
  expect(reportDays(dec.from, jan.to)).toBe(62);
  expect(reportGranularity('custom', dec.from, jan.to)).toBe('day');
  expect(reportGranularity('custom', dec.from, '2027-02-01')).toBe('month');
});

it('applies holiday hours on January 1 only and ends the previous shift at local midnight', () => {
  const hours: WorkingHours = {
    timezone: zone,
    weekly: [
      { weekday: 4, intervals: [{ start: '20:00', end: '24:00' }] },
      { weekday: 5, intervals: [{ start: '09:00', end: '17:00' }] },
    ],
    overrides: [{ date: january, intervals: [{ start: '00:00', end: '02:00' }] }],
  };
  expect(scheduledBreak(hours, december, '23:30–24:00')).toEqual({
    ok: true,
    range: { start: '2026-12-31T23:30', end: '2027-01-01T00:00' },
  });
  expect(scheduledBreak(hours, january, '00:00–00:30')).toEqual({
    ok: true,
    range: { start: '2027-01-01T00:00', end: '2027-01-01T00:30' },
  });
  expect(scheduledBreak(hours, january, '10–11')).toEqual({ ok: false, problem: 'outside' });
  expect(scheduledBreak(hours, '2027-01-08', '10–11').ok).toBe(true);
});

it.each([december, january])(
  'keeps the selected December summary after midnight with net dated %s',
  async (netDate) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-31T22:59:59Z'));
    const selected = todayIn(zone);
    expect(selected).toBe(december);
    vi.advanceTimersByTime(1000);
    expect(todayIn(zone)).toBe(january);

    const api = new BusinessApi('', { get: async () => null, set: async () => {} });
    const request = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(404, 'missing'))
      .mockResolvedValueOnce({
        date: december,
        scope: 'location',
        staff: [],
        payments: [],
        totalGrosze: 0,
        ownerShareGrosze: 0,
      })
      .mockResolvedValueOnce({ date: netDate, payments: [], revenueGrosze: 0, netGrosze: 0 });
    Object.assign(api, { authed: request });
    const result = readDayReport(api, salon, selected);
    if (netDate === december) {
      await expect(result).resolves.toMatchObject({ date: december, net: { date: december } });
    } else {
      await expect(result).rejects.toBeInstanceOf(ApiError);
    }
    const path = '/v1/organizations/o/locations/l/reports/';
    expect(request.mock.calls).toEqual([
      ['GET', path + 'day-report?date=2026-12-31'],
      ['GET', path + 'day-summary?date=2026-12-31&withSteps=1'],
      ['GET', path + 'day-net?date=2026-12-31'],
    ]);
  },
);
