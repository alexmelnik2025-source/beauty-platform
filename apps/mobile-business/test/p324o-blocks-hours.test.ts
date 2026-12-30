import { expect, it } from 'vitest';
import type { TimeBlock, WorkingHours } from '../src/api';
import { blockRange, blocksOfDay } from '../src/blocks';
import { scheduledBreak, timeOffRange, timeOffStatus } from '../src/hours';

const date = '2026-10-25';
const timezone = 'Europe/Warsaw';
const late = { start: '22:00', end: '24:00' };
const early = { start: '20:00', end: '22:00' };
const hours: WorkingHours = {
  timezone,
  weekly: [{ weekday: 7, intervals: [late, early] }],
  overrides: [],
};

it('clips overlapping blocks to a 25-hour salon day and excludes the next midnight', () => {
  const full = { id: 'full', start: '2026-10-24T21:30Z', end: '2026-10-25T23:00Z' } as TimeBlock;
  const rows = [{ ...full, id: 'late', start: '2026-10-25T22:30Z' }, full];
  expect(blocksOfDay(rows, [], date, timezone)).toMatchObject([
    { id: 'full', start: '00:00', end: '24:00' },
    { id: 'late', start: '23:30', end: '24:00' },
  ]);
  expect(blocksOfDay(rows, [], '2026-10-26', timezone)).toEqual([]);
});

it.each(['2026-02-29', ''])(
  'does not move a block from invalid date "%s" to another day',
  (day) => {
    expect(blockRange(day, '23:30', '24:00', timezone)).toBeNull();
  },
);

it('covers adjacent shifts through midnight regardless of response order without reordering the source', () => {
  expect(scheduledBreak(hours, date, '21:30–24')).toEqual({
    ok: true,
    range: { start: '2026-10-25T21:30', end: '2026-10-26T00:00' },
  });
  expect(hours.weekly[0]?.intervals).toEqual([late, early]);
});

it.each([{ intervals: [] }, { intervals: [late, { ...early, end: '21:59' }] }])(
  'respects a closed day or a one-minute gap: $intervals',
  ({ intervals }) => {
    const overrides = [{ date, intervals }];
    expect(scheduledBreak({ ...hours, overrides }, date, '21:30–24')).toEqual({
      ok: false,
      problem: 'outside',
    });
  },
);

it('distinguishes touching midnight from overlapping by one minute in the salon', () => {
  const existing = [
    {
      id: 'off',
      note: null,
      start: '2026-10-26T00:00',
      end: '2026-10-26T01:00',
      startsAt: '2026-10-25T23:00Z',
      endsAt: '2026-10-26T00:00Z',
    },
  ];
  const body = { start: '2026-10-25T23:30', end: '2026-10-26T00:00' };
  expect(timeOffStatus(existing, body, timezone)).toBe('available');
  expect(timeOffStatus(existing, { ...body, end: '2026-10-26T00:01' }, timezone)).toBe('overlap');
});

it.each(['', 'Unknown/Salon'])('rejects blocks without a usable salon zone "%s"', (zone) => {
  expect(blockRange(date, '23:30', '24:00', zone)).toBeNull();
});

it.each(['', 'Unknown/Salon'])('rejects breaks without a usable salon zone "%s"', (zone) => {
  expect(scheduledBreak({ ...hours, timezone: zone }, date, '23–24')).toEqual({
    ok: false,
    problem: 'invalid',
  });
});

it.each(['', 'Unknown/Salon'])('rejects days off without a usable salon zone "%s"', (zone) => {
  expect(
    timeOffRange({ ...hours, timezone: zone }, { from: date, to: date, part: null, note: '' }),
  ).toEqual({ ok: false, problem: 'badRange' });
});

it('does not use a shift with a missing start to cover a gap', () => {
  const intervals = [late, { end: '22:00' }] as (typeof late)[];
  expect(scheduledBreak({ ...hours, overrides: [{ date, intervals }] }, date, '21–24')).toEqual({
    ok: false,
    problem: 'outside',
  });
});
