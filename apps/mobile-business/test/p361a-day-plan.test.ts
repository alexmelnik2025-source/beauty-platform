import { expect, it } from 'vitest';
import type { Calendar } from '../src/api';
import { visitsOfDay } from '../src/day';
import { dayPlanText } from '../src/dayPlan';
import { pl } from '../src/locales/pl';

const labels = {
  ...pl.day,
  blocks: pl.blocks.title,
  wholeSalon: pl.blocks.wholeSalon,
  awaitingApproval: pl.visit.awaitingApproval,
};

it('shares a pending overnight visit only on its start date and leaves the next shift empty', () => {
  const calendar = {
    location: { timezone: 'Europe/Warsaw' },
    appointments: [
      {
        id: 'v1',
        date: '2026-12-31',
        time: '23:45',
        start: '2026-12-31T22:45:00Z',
        end: '2026-12-31T23:15:00Z',
        status: 'confirmed',
        awaitingApproval: true,
        staff: { id: 'a', displayName: 'Ada' },
        service: { name: 'Broda' },
        customer: { name: 'Jan', phone: '+48600100200' },
      },
    ],
  } as Calendar;
  function share(title: string, hours: string) {
    return dayPlanText(
      {
        salon: 'Salon',
        title,
        working: [{ name: 'Ada', hours }],
        visits: visitsOfDay(calendar, title),
        blocks: [],
      },
      labels,
    ).split('\n');
  }

  expect(share('2026-12-31', '20:00–24:00')).toEqual([
    'Salon — 2026-12-31',
    '',
    labels.working + ': Ada 20:00–24:00',
    '',
    '23:45–00:15 · Ada · Broda — Jan, +48600100200 (' + labels.awaitingApproval + ')',
  ]);
  expect(share('2027-01-01', '00:00–02:00')).toEqual([
    'Salon — 2027-01-01',
    '',
    labels.working + ': Ada 00:00–02:00',
    '',
    labels.empty,
  ]);
});
