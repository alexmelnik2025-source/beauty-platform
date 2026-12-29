import { describe, expect, it } from 'vitest';
import type { TimeBlock } from '../src/api';
import { blocksOfDay } from '../src/blocks';
import { timeIn, type DayVisit } from '../src/day';
import { dayPlanText } from '../src/dayPlan';
import { pl } from '../src/locales/pl';

const labels = {
  ...pl.day,
  blocks: pl.blocks.title,
  wholeSalon: pl.blocks.wholeSalon,
  awaitingApproval: pl.visit.awaitingApproval,
};
const zone = 'Asia/Kathmandu';
const date = '2026-12-31';
const overnight: TimeBlock = {
  id: 'b1',
  locationId: 'salon',
  staffId: null,
  date,
  time: '23:45',
  start: '2026-12-31T18:00:00Z',
  end: '2026-12-31T18:30:00Z',
  reason: 'Przerwa',
  seriesId: null,
  version: 1,
  deleted: false,
  updatedAt: '2026-12-30T12:00:00Z',
};
const visit: DayVisit = {
  id: 'v1',
  staffId: 's1',
  staff: 'Ola',
  service: 'Broda',
  start: '23:30',
  end: timeIn('2026-12-31T18:25:00Z', zone),
  status: 'confirmed',
  customer: 'Jan',
  phone: null,
  waiting: false,
  birthday: false,
};

describe('shared day plan', () => {
  it('keeps simultaneous visits separate and shows their local end times past midnight', () => {
    const second = {
      ...visit,
      id: 'v2',
      staffId: 's2',
      staff: 'Ada',
      customer: null,
      end: timeIn('2026-12-31T18:15:00Z', zone),
    };
    const plan = dayPlanText(
      {
        salon: 'Salon',
        title: date,
        working: [],
        visits: [visit, second],
        blocks: [],
      },
      labels,
    );
    expect(plan.split('\n').slice(4)).toEqual([
      '23:30–00:10 · Ola · Broda — Jan',
      '23:30–00:00 · Ada · Broda — Klient bez karty',
    ]);
  });

  it('keeps overlapping blocks on a day without visits and carries only the overnight part forward', () => {
    const untilMidnight = {
      ...overnight,
      id: 'b2',
      reason: 'Serwis',
      time: '23:30',
      start: '2026-12-31T17:45:00Z',
      end: '2026-12-31T18:15:00Z',
    };
    const share = (title: string) =>
      dayPlanText(
        {
          salon: 'Salon',
          title,
          visits: [],
          working: [],
          blocks: blocksOfDay([overnight, untilMidnight], [], title, zone),
        },
        labels,
      ).split('\n');

    expect(share(date)).toEqual([
      'Salon — 2026-12-31',
      '',
      labels.nobodyWorks,
      '',
      labels.empty,
      '',
      'Zablokowany czas:',
      '23:30–24:00 · Cały salon — Serwis',
      '23:45–24:00 · Cały salon — Przerwa',
    ]);
    expect(share('2027-01-01')).toEqual([
      'Salon — 2027-01-01',
      '',
      labels.nobodyWorks,
      '',
      labels.empty,
      '',
      'Zablokowany czas:',
      '00:00–00:15 · Cały salon — Przerwa',
    ]);
    expect(share('2027-01-02')).toEqual([
      'Salon — 2027-01-02',
      '',
      labels.nobodyWorks,
      '',
      labels.empty,
    ]);
  });
});
