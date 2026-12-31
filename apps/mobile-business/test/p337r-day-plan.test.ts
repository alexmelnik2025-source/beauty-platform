import { describe, expect, it } from 'vitest';
import type { Calendar } from '../src/api';
import { onlyMine, visitsOfDay } from '../src/day';
import { dayPlanText } from '../src/dayPlan';
import { pl } from '../src/locales/pl';

const labels = {
  ...pl.day,
  blocks: pl.blocks.title,
  wholeSalon: pl.blocks.wholeSalon,
  awaitingApproval: pl.visit.awaitingApproval,
};
const date = '2026-10-25';
const empty: Parameters<typeof dayPlanText>[0] = {
  salon: 'Salon',
  title: date,
  working: [],
  visits: [],
  blocks: [],
};

describe('day plan for the team chat', () => {
  it('keeps elapsed time order across the Warsaw rollback and shares only my clients on retry', () => {
    const appointment = (id: string, start: string, end: string, time: string) => ({
      id,
      date,
      time,
      start: date + 'T' + start + 'Z',
      end: date + 'T' + end + 'Z',
      status: 'confirmed',
      staff: { id: 'a', displayName: 'Ada' },
      service: { name: 'Broda' },
      customer: { name: 'Jan', phone: null },
    });
    const calendar = {
      location: { timezone: 'Europe/Warsaw' },
      appointments: [
        { ...appointment('late', '01:05', '01:20', '02:05'), customer: null },
        {
          ...appointment('other', '00:55', '01:05', '02:55'),
          staff: { id: 'b', displayName: 'Ada' },
          customer: { name: 'Piotr', phone: '+48600100200' },
        },
        { ...appointment('early', '00:40', '00:55', '02:40'), awaitingApproval: true },
      ],
    } as unknown as Calendar;
    const visits = visitsOfDay(calendar, date);
    expect(dayPlanText({ ...empty, visits }, labels)).toContain('Piotr, +48600100200');
    const mine = { ...empty, visits: onlyMine(visits, 'a') };
    const expected = [
      'Salon — ' + date,
      '',
      labels.nobodyWorks,
      '',
      '02:40–02:55 · Ada · Broda — Jan (' + labels.awaitingApproval + ')',
      '02:05–02:20 · Ada · Broda — ' + labels.walkIn,
    ].join('\n');
    expect(dayPlanText(mine, labels)).toBe(expected);
    expect(dayPlanText(mine, labels)).toBe(expected);
    expect(dayPlanText({ ...empty, visits: onlyMine(visits, 'c') }, labels)).toBe(
      ['Salon — ' + date, '', labels.nobodyWorks, '', labels.empty].join('\n'),
    );
  });

  it('distinguishes a missing specialist from a salon break on a day without bookings', () => {
    const block = {
      id: '1',
      start: '10:00',
      end: '11:00',
      staffId: 'a',
      staff: null,
      reason: '  ',
      seriesId: null,
    };
    const text = dayPlanText(
      {
        ...empty,
        working: [{ name: 'Ada', hours: '09:00–15:00' }],
        blocks: [
          block,
          { ...block, id: '2', start: '12:00', end: '13:00', staffId: null, reason: 'Przerwa' },
        ],
      },
      labels,
    );
    expect(text.split('\n')).toEqual([
      'Salon — ' + date,
      '',
      labels.working + ': Ada 09:00–15:00',
      '',
      labels.empty,
      '',
      labels.blocks + ':',
      '10:00–11:00 · ?',
      '12:00–13:00 · ' + labels.wholeSalon + ' — Przerwa',
    ]);
  });
});
