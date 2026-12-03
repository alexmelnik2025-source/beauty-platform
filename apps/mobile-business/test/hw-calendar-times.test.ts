import { expect, it } from 'vitest';
import type { Availability, TimeBlock } from '../src/api';
import { blocksOfDay } from '../src/blocks';
import { freeTimes } from '../src/newVisit';

const date = '2027-10-31';
const timezone = 'Europe/Warsaw';

it('orders bookable instants across the rollback and labels both occurrences of a repeated hour', () => {
  const slot = (time: string, offset: string, staffIds = ['anna']) => ({
    date,
    time,
    start: date + 'T' + time + ':00' + offset,
    staffIds,
    discountPercent: null,
  });
  const first = slot('02:30', '+02:00');
  const second = slot('02:30', '+01:00');
  const between = slot('02:45', '+02:00');
  const after = slot('03:00', '+01:00');
  const availability: Availability = {
    timezone,
    durationMinutes: 45,
    serviceId: 'cut',
    slots: [second, slot('02:45', '+01:00', ['other']), after, between, first],
  };
  expect(freeTimes(availability, 'anna', date)).toEqual([
    { start: first.start, time: '02:30', label: '02:30 (GMT+2)' },
    { start: between.start, time: '02:45', label: '02:45 (GMT+2)' },
    { start: second.start, time: '02:30', label: '02:30 (GMT+1)' },
    { start: after.start, time: '03:00' },
  ]);
});

it('lists the overnight block before both blocks in the repeated hour, by actual start', () => {
  const block = (id: string, start: string, end: string): TimeBlock => ({
    id,
    start,
    end,
    date: start.slice(0, 10),
    time: start.slice(11, 16),
    locationId: 'loc',
    staffId: null,
    reason: null,
    seriesId: null,
    version: 1,
    updatedAt: start,
    deleted: false,
  });
  const blocks = [
    block('winter', date + 'T02:05:00+01:00', date + 'T02:20:00+01:00'),
    block('night', '2027-10-30T23:45:00+02:00', date + 'T00:15:00+02:00'),
    block('summer', date + 'T02:45:00+02:00', date + 'T02:55:00+02:00'),
  ];
  expect(
    blocksOfDay(blocks, [], date, timezone).map(({ id, start, end }) => [id, start, end]),
  ).toEqual([
    ['night', '00:00', '00:15'],
    ['summer', '02:45', '02:55'],
    ['winter', '02:05', '02:20'],
  ]);
});
