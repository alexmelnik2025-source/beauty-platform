import { expect, it } from 'vitest';
import type { WorkingHours } from '../src/api';
import {
  scheduledBreak,
  specialInput,
  timeOffRange,
  timeOffStatus,
  weekInputs,
} from '../src/hours';

const hours = { timezone: 'Europe/Warsaw', weekly: [], overrides: [] };
const leave = { from: '2024-01-01', to: '2024-12-31', part: null, note: '' };

it('counts the last day of leave towards the API limit of 366 local days', () => {
  expect(timeOffRange(hours, leave)).toEqual({
    ok: true,
    range: { start: '2024-01-01T00:00', end: '2025-01-01T00:00' },
  });
  expect(timeOffRange(hours, { ...leave, to: '2025-01-01' })).toEqual({
    ok: false,
    problem: 'badRange',
  });
});

it('rejects a skipped local day whose two midnights resolve to the same instant', () => {
  expect(
    timeOffRange(
      { ...hours, timezone: 'Pacific/Apia' },
      {
        ...leave,
        from: '2011-12-30',
        to: '2011-12-30',
      },
    ),
  ).toEqual({ ok: false, problem: 'badRange' });
});

it('recognises a retry when the API shifted midnight to 01:00 in Santiago', () => {
  const request = { start: '2026-09-06T00:00', end: '2026-09-07T00:00' };
  const saved = {
    id: 'sun',
    start: '2026-09-06T01:00',
    end: request.end,
    startsAt: '2026-09-06T04:00:00Z',
    endsAt: '2026-09-07T03:00:00Z',
    note: null,
  };
  expect(timeOffStatus([saved], request, 'America/Santiago')).toBe('saved');
  expect(timeOffStatus([saved], { ...request, note: 'Other' }, 'America/Santiago')).toBe('overlap');
});

const incomplete = { timezone: hours.timezone } as WorkingHours;
it('shows empty weekly fields without a weekly list', () => {
  expect(weekInputs(incomplete)).toEqual(weekInputs(hours));
});
it('shows no special hours without an override list', () => {
  expect(specialInput(incomplete, '2026-09-06')).toBe('');
});
it('does not allow a break without any shifts', () => {
  expect(scheduledBreak(incomplete, '2026-09-06', '23–24')).toEqual({
    ok: false,
    problem: 'outside',
  });
});
