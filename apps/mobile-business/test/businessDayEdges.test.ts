import { describe, expect, it } from 'vitest';
import type { Calendar, TillClose } from '../src/api';
import { onlyMine, staffOfDay, todayIn, visitsOfDay } from '../src/day';
import { dayPlanText } from '../src/dayPlan';
import { hoursOff, weeklyBody } from '../src/hours';
import { newRule, rulesToSave } from '../src/happyHours';
import { pl } from '../src/locales/pl';
import { openStatus, salonNow, todayHoursText, type PublicHours } from '../src/openNow';
import { changedSinceClose, expectedParts, parseCash, tillDifference } from '../src/tillClose';

const zone = 'Europe/Warsaw';
const interval = (start: string, end: string) => ({ start, end });
const statusAt = (salon: PublicHours, utc: string) =>
  openStatus(salon, salonNow(Date.parse(utc), salon.timezone));
const schedule = (
  date: string,
  intervals: PublicHours['todayHours']['intervals'],
): PublicHours => ({
  timezone: zone,
  todayHours: { date, intervals },
  openingHours: [],
});

describe('opening times across the Warsaw clock changes', () => {
  it('opens at the first existing minute and skips intervals wholly in the spring gap', () => {
    const salon = schedule('2026-03-29', [interval('02:05', '02:10'), interval('02:15', '03:30')]);
    expect(statusAt(salon, '2026-03-29T00:50Z')).toEqual({ kind: 'opensToday', at: '03:00' });
    expect(statusAt(salon, '2026-03-29T01:00Z')).toEqual({ kind: 'open', until: '03:30' });
    expect(statusAt(salon, '2026-03-29T01:30Z')).toEqual({ kind: 'closed' });
  });

  it('uses the first existing opening minute when looking ahead to Sunday', () => {
    const salon = schedule('2026-03-28', []);
    salon.openingHours = [{ weekday: 7, intervals: [interval('02:15', '03:30')] }];
    expect(statusAt(salon, '2026-03-28T12:00Z')).toEqual({
      kind: 'opensLater',
      inDays: 1,
      weekday: 7,
      at: '03:00',
    });
  });

  it('keeps overlapping shifts open across the jump and closes at their last end', () => {
    const salon = schedule('2026-03-29', [
      interval('03:10', '04:00'),
      interval('01:00', '02:30'),
      interval('02:45', '03:15'),
    ]);
    expect(statusAt(salon, '2026-03-29T00:59Z')).toEqual({ kind: 'open', until: '04:00' });
    expect(statusAt(salon, '2026-03-29T02:00Z')).toEqual({ kind: 'closed' });
  });

  it('finds the second opening after the first occurrence has closed', () => {
    const salon = schedule('2026-10-25', [interval('02:10', '02:40')]);
    expect(statusAt(salon, '2026-10-25T00:45Z')).toEqual({ kind: 'opensToday', at: '02:10' });
    expect(statusAt(salon, '2026-10-25T01:10Z')).toEqual({ kind: 'open', until: '02:40' });
    expect(statusAt(salon, '2026-10-25T01:45Z')).toEqual({ kind: 'closed' });
  });

  it('closes when the clock rolls out of the interval and reopens in the repeated hour', () => {
    const salon = schedule('2026-10-25', [interval('02:45', '03:20')]);
    expect(statusAt(salon, '2026-10-25T00:50Z')).toEqual({ kind: 'open', until: '02:00' });
    expect(statusAt(salon, '2026-10-25T01:00Z')).toEqual({ kind: 'opensToday', at: '02:45' });
  });
});

const date = '2026-10-25';
const labels = {
  working: pl.day.working,
  nobodyWorks: pl.day.nobodyWorks,
  empty: pl.day.empty,
  blocks: pl.blocks.title,
  wholeSalon: pl.blocks.wholeSalon,
  walkIn: pl.day.walkIn,
  awaitingApproval: pl.visit.awaitingApproval,
};
const calendar = {
  location: { id: 'l', name: 'Salon', currency: 'PLN', timezone: zone, slotStepMinutes: 15 },
  from: date,
  to: date,
  appointments: [],
  staff: [],
  blocks: [],
  timeOff: [],
} satisfies Calendar;

describe('day list and shared plan', () => {
  it('orders the repeated hour by instant, includes an unassigned visit and shows the offset change in the plan', () => {
    const visit = {
      id: 'first',
      date,
      time: '02:45',
      start: date + 'T02:45:00+02:00',
      end: date + 'T02:15:00+01:00',
      status: 'confirmed',
      service: { name: 'Broda' },
      staff: null,
      customer: null,
    };
    // The calendar endpoint can return an appointment without its related specialist.
    const appointments = [
      {
        ...visit,
        id: 'second',
        time: '02:20',
        start: date + 'T02:20:00+01:00',
        end: date + 'T02:50:00+01:00',
        staff: { id: 's', displayName: 'Ola' },
      },
      visit,
    ] as unknown as Calendar['appointments'];
    const visits = visitsOfDay({ ...calendar, appointments }, date);
    expect(visits.map((v) => v.id)).toEqual(['first', 'second']);
    expect(onlyMine(visits, 's').map((v) => v.id)).toEqual(['second']);
    const text = dayPlanText(
      { salon: 'Salon', title: date, visits, working: [], blocks: [] },
      labels,
    );
    expect(text).toContain('02:45 GMT+2–02:15 GMT+1 · — · Broda');
    expect(text).toContain('02:20–02:50 · Ola · Broda');
  });

  it('shares the empty day with the existing labels', () => {
    const visits = visitsOfDay(calendar, date);
    const working = staffOfDay(calendar, date);
    expect(dayPlanText({ salon: 'Salon', title: date, visits, working, blocks: [] }, labels)).toBe(
      ['Salon — ' + date, '', labels.nobodyWorks, '', labels.empty].join('\n'),
    );
  });

  it('keeps calendar navigation usable and suppresses opening times for an unknown zone', () => {
    const timezone = 'Europe/Warszawa';
    const now = Date.parse('2026-10-25T23:20Z');
    const salon = { ...schedule(date, [interval('10:00', '24:00')]), timezone };
    expect(todayIn(timezone, new Date(now))).toBe('2026-10-26');
    expect(openStatus(salon, salonNow(now, timezone))).toEqual({ kind: 'unknown' });
    expect(todayHoursText(salon, now)).toBe('');
  });
});

describe('night shifts and promotions', () => {
  it('saves a Sunday night shift on its two local dates and rejects overlaps on either date', () => {
    const days = { 7: '23-24', 1: '0-2' };
    expect(weeklyBody(days)).toEqual({
      ok: true,
      days: [
        { weekday: 1, intervals: [interval('00:00', '02:00')] },
        { weekday: 7, intervals: [interval('23:00', '24:00')] },
      ],
    });
    expect(hoursOff(date, '23-24')).toEqual({ start: date + 'T23:00', end: '2026-10-26T00:00' });
    expect(weeklyBody({ ...days, 1: '1-3,0-2' })).toEqual({ ok: false, weekday: 1 });
  });

  it('preserves overlapping discount rules and accepts midnight only as the end of the local day', () => {
    const form = { weekdays: [7], start: '23:00', end: '24:00', percent: '15', staffIds: [] };
    const added = newRule(form);
    expect(added.ok).toBe(true);
    if (!added.ok) throw new Error('Expected a valid late discount');
    const existing = {
      id: 'r',
      kind: 'hours' as const,
      lastMinuteHours: null,
      weekdays: [7],
      start: '22:00',
      end: '23:30',
      discountPercent: 10,
      staffIds: [],
      serviceIds: [],
    };
    expect(
      rulesToSave([existing], { add: added.rule }).map((r) => [r.start, r.end, r.discountPercent]),
    ).toEqual([
      ['22:00', '23:30', 10],
      ['23:00', '24:00', 15],
    ]);
    expect(newRule({ ...form, end: '01:00' })).toEqual({ ok: false, problem: 'hours' });
  });
});

it('closes an empty till at zero and reconciles a later cash voucher sale without visits', () => {
  const view: TillClose = {
    date,
    currency: 'PLN',
    expectedCashGrosze: 0,
    visitsCashGrosze: 0,
    visitsVoucherGrosze: 0,
    visitsProductsGrosze: 0,
    vouchersCashGrosze: 0,
    otherPayments: [],
    cashInGrosze: 0,
    cashOutGrosze: 0,
    movements: [],
    unclosedDay: null,
    close: {
      countedCashGrosze: 0,
      expectedCashGrosze: 0,
      differenceGrosze: 0,
      note: null,
      nonCashChecked: false,
      closedByName: 'Ola',
      closedAt: '2026-10-25T18:00:00Z',
    },
  };
  expect(parseCash('0,00')).toBe(0);
  expect(expectedParts(view)).toEqual({ kind: 'visits', visits: 0 });
  expect(tillDifference(view.close!)).toEqual({ kind: 'matches' });
  expect(changedSinceClose(view)).toBe(false);
  const later = { ...view, vouchersCashGrosze: 5000, expectedCashGrosze: 5000 };
  expect(expectedParts(later)).toEqual({
    kind: 'withMovements',
    visits: 0,
    total: 5000,
    cashIn: 0,
    cashOut: 0,
  });
  expect(changedSinceClose(later)).toBe(true);
});
