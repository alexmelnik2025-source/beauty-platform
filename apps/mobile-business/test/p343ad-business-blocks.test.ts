import { describe, expect, it } from 'vitest';
import { BusinessApi, type TimeBlock, type WorkingHours } from '../src/api';
import { blockRange, blocksOfDay, newBlockExists } from '../src/blocks';
import { timeOffRange, timeOffStatus } from '../src/hours';

const timezone = 'Europe/Warsaw';
const hours: WorkingHours = { timezone, weekly: [], overrides: [] };

describe('weekly blocks across the Warsaw spring clock change', () => {
  const request = {
    ...blockRange('2027-03-21', '00:00', '24:00', timezone)!,
    staffId: 's1',
    reason: null,
  };
  const sunday: TimeBlock = {
    id: 'b2',
    locationId: 'l1',
    staffId: 's1',
    date: '2027-03-28',
    time: '00:00',
    start: '2027-03-27T23:00:00Z',
    end: '2027-03-28T22:00:00Z',
    reason: null,
    seriesId: 'weekly',
    version: 1,
    deleted: false,
    updatedAt: '2027-03-01T10:00:00Z',
  };

  it('recognizes the 23-hour second Sunday when visits prevented the first block', () => {
    const found = (row: TimeBlock) => newBlockExists([row], new Set(), request, 2, timezone);
    expect(found(sunday)).toBe(true);
    expect(found({ ...sunday, end: '2027-03-28T23:00:00Z' })).toBe(false);
    expect(found({ ...sunday, staffId: 's2' })).toBe(false);
    expect(found({ ...sunday, seriesId: null })).toBe(false);
    expect(newBlockExists([sunday], new Set(['b2']), request, 2, timezone)).toBe(false);
  });

  it('shows the entire local Sunday without blocking either adjacent day', () => {
    const day = (date: string) => blocksOfDay([sunday], [], date, timezone);
    expect(day('2027-03-27')).toEqual([]);
    expect(day('2027-03-28')).toMatchObject([
      { start: '00:00', end: '24:00', seriesId: 'weekly', staffId: 's1' },
    ]);
    expect(day('2027-03-29')).toEqual([]);
  });
});

describe('appointment conflicts at the end of a salon day', () => {
  it('distinguishes a one-minute overlap from leave starting at the next midnight', () => {
    const leave = [
      {
        id: 'off',
        start: '2027-03-28T00:00',
        end: '2027-03-29T00:00',
        startsAt: '2027-03-27T23:00:00Z',
        endsAt: '2027-03-28T22:00:00Z',
        note: null,
      },
    ];
    const status = (start: string) =>
      timeOffStatus(leave, { start, end: '2027-03-29T01:00' }, timezone);
    expect(status('2027-03-28T23:59')).toBe('overlap');
    expect(status('2027-03-29T00:00')).toBe('available');
  });

  it('checks the same Sunday for a block and leave without retrying over visits', async () => {
    const calls: unknown[] = [];
    const conflict = { code: 'APPOINTMENTS_IN_THE_WAY' };
    const fetchFn = async (url: string, init?: RequestInit) => {
      if (url.endsWith('/auth/refresh')) {
        return Response.json({
          accessToken: 'a1',
          expiresIn: 900,
          refreshToken: 'refresh-token-0123456789new',
        });
      }
      calls.push([new URL(url).pathname, JSON.parse(String(init?.body))]);
      return Response.json({ error: conflict, affectedCount: 2 }, { status: 409 });
    };
    const store = { get: async () => 'refresh-token-0123456789abc', set: async () => undefined };
    const api = new BusinessApi('https://api.test', store, fetchFn);
    await api.restore();

    const date = '2027-03-28';
    const block = blockRange(date, '00:00', '24:00', timezone)!;
    const leave = timeOffRange(hours, { from: date, to: date, part: null, note: '' });
    if (!leave.ok) throw new Error(leave.problem);

    const warning = { ...conflict, status: 409, affectedCount: 2 };
    const saveBlock = api.addTimeBlock('o1', 'l1', { ...block, staffId: 's1' });
    await expect(saveBlock).rejects.toMatchObject(warning);
    const off = api.addTimeOff('o1', 'l1', 's1', { ...leave.range, checkAppointments: true });
    await expect(off).rejects.toMatchObject(warning);
    expect(calls).toEqual([
      [
        '/v1/organizations/o1/locations/l1/time-blocks',
        {
          staffId: 's1',
          start: '2027-03-28T00:00:00+01:00',
          end: '2027-03-29T00:00:00+02:00',
        },
      ],
      [
        '/v1/organizations/o1/locations/l1/staff/s1/time-off',
        { start: '2027-03-28T00:00', end: '2027-03-29T00:00', checkAppointments: true },
      ],
    ]);
  });
});
