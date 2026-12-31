import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import type { Calendar, TimeBlockList } from '../src/api';
import { useDayList } from '../src/screens/useDayList';

const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
const date = '2026-12-29';
const visit = {
  id: 'a',
  date,
  time: '00:10',
  start: '2026-12-28T23:10Z',
  end: '2026-12-28T23:40Z',
  service: { name: 'Cut' },
  status: 'confirmed',
};
const shift = {
  id: 's',
  displayName: 'Anna',
  days: [{ date, intervals: [{ start: '09:00', end: '12:00' }] }],
};
function read(data: unknown, blocks: unknown = []) {
  let result!: ReturnType<typeof useDayList>;
  function Probe() {
    result = useDayList(
      data as Calendar,
      date,
      null,
      blocks as TimeBlockList,
      [],
      'Europe/Warsaw',
      null,
    );
    return null;
  }
  renderToStaticMarkup(createElement(Probe));
  return result;
}
it('distinguishes an empty calendar from missing appointments', () => {
  expect(read({ from: date, appointments: [] })).toEqual({
    visits: [],
    working: [],
    dayBlocks: [],
  });
  expect(read({ from: date, staff: [shift] }, {})).toMatchObject({
    visits: null,
    working: [{ name: 'Anna' }],
    dayBlocks: [],
  });
});
it('keeps valid visits and uses the saved zone without location', () => {
  expect(
    read({ from: date, appointments: [null, { ...visit, service: null }, visit], staff: [] })
      .visits,
  ).toMatchObject([{ id: 'a', end: '00:40' }]);
});
it('keeps valid hours beside incomplete staff, days and intervals', () => {
  expect(
    read({
      from: date,
      location: { timezone: 'UTC' },
      appointments: [],
      staff: [
        null,
        {},
        { ...shift, days: [null, { date, intervals: [null, {}, ...shift.days[0]!.intervals] }] },
      ],
    }).working,
  ).toEqual([{ name: 'Anna', hours: '09:00–12:00' }]);
});
it('ignores a late response including its zone but retains independent blocks', () => {
  expect(
    read(
      { from: '2026-12-28', location: { timezone: 'UTC' }, appointments: [visit], staff: [shift] },
      [visit],
    ),
  ).toMatchObject({ visits: null, working: [], dayBlocks: [{ start: '00:10' }] });
});
