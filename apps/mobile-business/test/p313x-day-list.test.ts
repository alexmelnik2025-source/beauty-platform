import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import type { Calendar, TimeBlock, TimeBlockList } from '../src/api';
import { useDayList } from '../src/screens/useDayList';

const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const date = '2027-01-01';
const calendar: Calendar = {
  from: date,
  to: date,
  location: {
    id: 'salon',
    name: 'Salon',
    timezone: 'Europe/Warsaw',
    currency: 'PLN',
    slotStepMinutes: 15,
  },
  appointments: [],
  timeOff: [],
  staff: [],
  blocks: [],
};
const overnight: TimeBlock = {
  id: 'break',
  locationId: 'salon',
  staffId: null,
  date: '2026-12-31',
  time: '23:45',
  start: '2026-12-31T22:45:00Z',
  end: '2026-12-31T23:15:00Z',
  reason: null,
  seriesId: null,
  deleted: false,
  version: 1,
  updatedAt: '2026-12-31T12:00:00Z',
};

function readDay(response: Calendar, blocks: TimeBlockList, zone = 'Europe/Warsaw') {
  let result!: ReturnType<typeof useDayList>;
  function Probe() {
    result = useDayList(response, date, null, blocks, [], zone, null);
    return null;
  }
  renderToStaticMarkup(createElement(Probe));
  return result;
}

it('uses the current calendar zone even if the cached salon zone is behind', () => {
  expect(readDay(calendar, [overnight], 'UTC').dayBlocks).toMatchObject([
    { start: '00:00', end: '00:15' },
  ]);
});

it('excludes a block ending exactly at salon midnight even if the cached zone is ahead', () => {
  const block = { ...overnight, end: '2026-12-31T23:00:00Z' };
  expect(readDay(calendar, [block], 'Europe/Kyiv').dayBlocks).toEqual([]);
});

it('ignores a late calendar while retaining independently loaded blocks for the selected date', () => {
  const late = {
    ...calendar,
    from: overnight.date,
    location: { ...calendar.location, timezone: 'UTC' },
  };
  expect(readDay(late, [overnight])).toMatchObject({
    visits: null,
    working: [],
    dayBlocks: [{ start: '00:00', end: '00:15' }],
  });
});

it.each([{ end: '' }, { start: '2026-12-31T23:30:00Z' }])(
  'keeps valid blocks alongside an invalid interval %j',
  (change) => {
    expect(readDay(calendar, [{ ...overnight, ...change }, overnight]).dayBlocks).toMatchObject([
      { start: '00:00', end: '00:15' },
    ]);
  },
);
