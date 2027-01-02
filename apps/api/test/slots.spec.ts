import { describe, expect, it } from 'vitest';
import {
  handyStarts,
  mergeSlots,
  staffSlots,
  type SlotQuery,
  type StaffSchedule,
} from '../src/scheduling/slots';
import { instantToLocal, zonedToInstant } from '../src/scheduling/time';

const WARSAW = 'Europe/Warsaw';
const h = (hours: number, minutes = 0) => hours * 60 + minutes;

function schedule(
  weekly: Record<number, [number, number][]>,
  extra: Partial<StaffSchedule> = {},
): StaffSchedule {
  return {
    staffId: 'kasia',
    weekly: new Map(
      Object.entries(weekly).map(([day, intervals]) => [
        Number(day),
        intervals.map(([startMinute, endMinute]) => ({ startMinute, endMinute })),
      ]),
    ),
    overrides: new Map(),
    busy: [],
    ...extra,
  };
}

function query(date: string, extra: Partial<SlotQuery> = {}): SlotQuery {
  return {
    timeZone: WARSAW,
    from: date,
    to: date,
    durationMinutes: 60,
    bufferMinutes: 0,
    stepMinutes: 60,
    earliestStart: 0,
    latestStart: Number.POSITIVE_INFINITY,
    ...extra,
  };
}

const times = (instants: number[]) => instants.map((t) => instantToLocal(t, WARSAW).time);

describe('slot calculation', () => {
  it('offers start times only where the service and its buffer fit', () => {
    // Thursday 22.10.2026, 09:00–13:00 and 14:00–17:00 (lunch break), 45 min + 15 min buffer.
    const slots = staffSlots(
      schedule({
        4: [
          [h(9), h(13)],
          [h(14), h(17)],
        ],
      }),
      query('2026-10-22', { durationMinutes: 45, bufferMinutes: 15, stepMinutes: 15 }),
    );
    const t = times(slots);
    expect(t[0]).toBe('09:00');
    expect(t).toContain('12:00'); // 12:00 + 60 = 13:00, fits exactly
    expect(t).not.toContain('12:15'); // would run into the break
    expect(t).not.toContain('13:00'); // break
    expect(t).toContain('14:00');
    expect(t.at(-1)).toBe('16:00');
  });

  it('skips time off and other busy time, including the new service buffer', () => {
    const busy = [
      {
        start: zonedToInstant('2026-10-22', h(10), WARSAW),
        end: zonedToInstant('2026-10-22', h(11), WARSAW),
      },
    ];
    const t = times(
      staffSlots(
        schedule({ 4: [[h(9), h(13)]] }, { busy }),
        query('2026-10-22', { durationMinutes: 45, bufferMinutes: 15, stepMinutes: 15 }),
      ),
    );
    expect(t).toEqual(['09:00', '11:00', '11:15', '11:30', '11:45', '12:00']);
  });

  it('special hours replace the weekly template for that date only', () => {
    const s = schedule({ 4: [[h(9), h(12)]] });
    s.overrides.set('2026-10-22', [{ startMinute: h(15), endMinute: h(17) }]);
    const t = times(staffSlots(s, query('2026-10-22', { to: '2026-10-29' })));
    expect(t).toEqual(['15:00', '16:00', '09:00', '10:00', '11:00']); // 22.10 special, 29.10 normal
  });

  it('respects the earliest start (minimum lead time) and the horizon', () => {
    const s = schedule({ 4: [[h(9), h(13)]] });
    const t = times(
      staffSlots(
        s,
        query('2026-10-22', {
          earliestStart: zonedToInstant('2026-10-22', h(10, 30), WARSAW),
          latestStart: zonedToInstant('2026-10-22', h(12), WARSAW),
        }),
      ),
    );
    expect(t).toEqual(['11:00']);
  });

  it('hours that touch are one stretch of work, each with its own start times', () => {
    const q = query('2026-10-22', { durationMinutes: 60, stepMinutes: 30 });
    const t = times(
      staffSlots(
        schedule({
          4: [
            [h(12), h(14)],
            [h(9, 10), h(12)],
          ],
        }),
        q,
      ),
    );
    expect(t).toEqual([
      '09:10',
      '09:40',
      '10:10',
      '10:40',
      '11:10',
      '11:40', // runs over 12:00
      '12:00',
      '12:30',
      '13:00',
    ]);
    const long = { ...q, durationMinutes: 240 };
    expect(
      times(
        staffSlots(
          schedule({
            4: [
              [h(9), h(12)],
              [h(12), h(14)],
            ],
          }),
          long,
        ),
      ),
    ).toEqual(['09:00', '09:30', '10:00']);
  });

  it('no working hours → no slots', () => {
    expect(staffSlots(schedule({}), query('2026-10-22'))).toEqual([]);
  });
});

describe('daylight saving time (Europe/Warsaw)', () => {
  it('29.03.2026: no slot in the skipped hour 02:00–03:00', () => {
    const t = times(staffSlots(schedule({ 7: [[h(0), h(6)]] }), query('2026-03-29')));
    expect(t).toEqual(['00:00', '01:00', '03:00', '04:00', '05:00']);
  });

  it('25.10.2026: the repeated hour 02:00 is offered once, never twice', () => {
    const t = times(staffSlots(schedule({ 7: [[h(0), h(6)]] }), query('2026-10-25')));
    expect(t).toEqual(['00:00', '01:00', '02:00', '03:00', '04:00', '05:00']);
    expect(new Set(t).size).toBe(t.length);
  });

  it('normal hours on transition days keep their wall-clock times', () => {
    const spring = staffSlots(schedule({ 7: [[h(9), h(11)]] }), query('2026-03-29'));
    expect(spring.map((t) => new Date(t).toISOString())).toEqual([
      '2026-03-29T07:00:00.000Z', // 09:00 CEST (+2)
      '2026-03-29T08:00:00.000Z',
    ]);
    const autumn = staffSlots(schedule({ 7: [[h(9), h(11)]] }), query('2026-10-25'));
    expect(autumn.map((t) => new Date(t).toISOString())).toEqual([
      '2026-10-25T08:00:00.000Z', // 09:00 CET (+1)
      '2026-10-25T09:00:00.000Z',
    ]);
  });
});

describe('"any staff member"', () => {
  it('merges slots and lists who is free at each time', () => {
    const kasia = schedule({ 4: [[h(9), h(11)]] });
    const ola = { ...schedule({ 4: [[h(10), h(12)]] }), staffId: 'ola' };
    const slots = mergeSlots([kasia, ola], query('2026-10-22'));
    expect(slots.map((s) => [s.time, s.staffIds])).toEqual([
      ['09:00', ['kasia']],
      ['10:00', ['kasia', 'ola']],
      ['11:00', ['ola']],
    ]);
    expect(slots[0]).toMatchObject({ date: '2026-10-22', start: '2026-10-22T07:00:00.000Z' });
  });
});

it.each([5, 45])('keeps the %i-minute grid up to midnight including cleanup', (stepMinutes) => {
  const staff = schedule({ 4: [[h(22), h(24)]] });
  const q = query('2026-10-22', { stepMinutes, durationMinutes: 60, bufferMinutes: 15 });
  const slots = times(staffSlots(staff, q));
  expect(slots).toHaveLength(stepMinutes === 5 ? 10 : 2);
  expect(slots.at(-1)).toBe('22:45');
  expect(staffSlots(staff, { ...q, durationMinutes: 125 })).toEqual([]);
});

describe('"Najpierw wygodne": times that leave no useless gap', () => {
  const DAY = '2026-10-22';
  const at = (minute: number) => zonedToInstant(DAY, minute, WARSAW);
  const busy = (from: number, to: number) => ({ start: at(from), end: at(to) });
  const quarter = (extra: Partial<SlotQuery> = {}) => query(DAY, { stepMinutes: 15, ...extra });
  const handy = (s: StaffSchedule, q: SlotQuery, shortest?: number) =>
    times([...handyStarts(s, q, staffSlots(s, q), shortest)]);

  it('touches the neighbour or leaves room for the shortest service, with the break and a visit', () => {
    // 09:00–13:00, a visit 10:30–11:00, then the break. One hour; the shortest takes 30 minutes.
    const s = schedule(
      {
        4: [
          [h(9), h(13)],
          [h(14), h(15)],
        ],
      },
      { busy: [busy(h(10, 30), h(11))] },
    );
    expect(times(staffSlots(s, quarter()))).toEqual([
      ...['09:00', '09:15', '09:30'],
      ...['11:00', '11:15', '11:30', '11:45', '12:00', '14:00'],
    ]);
    // 09:15 would leave 15 minutes on both sides; 11:15 and 11:45 a quarter on one.
    expect(handy(s, quarter(), 30)).toEqual(['09:00', '09:30', '11:00', '11:30', '12:00', '14:00']);
    // With a shortest service of 45 minutes half an hour is lost too.
    expect(handy(s, quarter(), 45)).toEqual(['11:00', '12:00', '14:00']);
  });

  it('counts the cleaning of the visit itself', () => {
    const s = schedule({ 4: [[h(9), h(11)]] });
    // 60 + 15 minutes: after 09:15 half an hour is left, after 09:30 a quarter.
    expect(handy(s, quarter({ bufferMinutes: 15 }), 30)).toEqual(['09:00', '09:45']);
    expect(handy(s, quarter({ bufferMinutes: 15 }), 15)).toEqual([
      ...['09:00', '09:15', '09:30', '09:45'],
    ]);
  });

  it('does not count what is lost anyway: the grid after a visit, and the time already gone', () => {
    // A visit with cleaning ends at 10:10: the first time of the grid is 10:15.
    const s = schedule({ 4: [[h(9), h(12)]] }, { busy: [busy(h(9), h(10, 10))] });
    expect(handy(s, quarter(), 30)).toEqual(['10:15', '11:00']);
    const late = quarter({ earliestStart: at(h(10, 20)) });
    expect(handy(s, late, 30)).toEqual(['10:30', '11:00']);
  });

  it('marks a time only when it is handy for everybody free then, and never by itself', () => {
    const kasia = schedule({ 4: [[h(9), h(11)]] });
    const jan = { ...schedule({ 4: [[h(9, 15), h(11)]] }), staffId: 'jan' };
    const shortest = new Map([
      ['kasia', 30],
      ['jan', 30],
    ]);
    const marked = mergeSlots([kasia, jan], quarter(), shortest);
    expect(marked.filter((slot) => slot.handy).map((slot) => slot.time)).toEqual([
      '09:00',
      '10:00',
    ]);
    expect(marked.find((slot) => slot.time === '09:15')!.staffIds).toEqual(['kasia', 'jan']);
    // The same times, in the same order, without the mark.
    const plain = mergeSlots([kasia, jan], quarter());
    expect(plain.some((slot) => 'handy' in slot)).toBe(false);
    expect(marked.map(({ handy: _, ...slot }) => slot)).toEqual(plain);
  });
});
