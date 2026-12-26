import { describe, expect, it } from 'vitest';
import type { ClientAppointment, Slot } from '../src/api';
import {
  ANY_STAFF,
  dayChip,
  formatDay,
  formatDate,
  formatMoment,
  formatPrice,
  groupByDay,
  nearestByStaff,
  nearestText,
  salonAddress,
  servicePriceText,
  salonsOf,
  slotsByDay,
  visitActions,
  visitSummaryLines,
} from '../src/format';
import { DICTIONARIES } from '../src/i18n';

const visit = (id: string, date: string): ClientAppointment =>
  ({ id, date, time: '10:00' }) as ClientAppointment;

describe('format', () => {
  it('names the salon-local day without shifting it by the phone’s time zone', () => {
    expect(formatDay('2026-11-10', 'pl')).toBe('wtorek, 10 listopada');
    expect(formatDay('2026-11-10', 'en')).toContain('Tuesday');
  });

  it('prices in the salon currency from hundredths', () => {
    expect(formatPrice(9000, 'PLN', 'pl').replace(/\s/g, ' ')).toBe('90 zł');
    expect(formatPrice(9000, 'EUR', 'en')).toBe('€90.00');
    expect(formatPrice(50000, 'TRY', 'pl').replace(/\s/g, ' ')).toBe('500,00 TRY');
  });

  it.each(['HUF', 'ALL'])('keeps the hundredths of %s, which Intl rounds to whole units', (c) => {
    for (const locale of ['pl', 'en', 'uk', 'ru'] as const)
      for (const amount of [1, 45000, 45050, 45099]) {
        const price = formatPrice(amount, c, locale);
        expect(price.match(/\d+/g), `${c} ${locale}: ${price}`).toEqual(
          (amount / 100).toFixed(2).split('.'),
        );
      }
    expect(formatPrice(45050, 'PLN', 'en').replace(/\s/g, ' ')).toBe('450,50 zł');
  });

  it.each([
    [0, '0 zł'],
    [1, '0,01 zł'],
    [2_147_483_647, '21 474 836,47 zł'],
  ] as const)('keeps every grosz of %i', (grosze, expected) => {
    expect(formatPrice(grosze, 'PLN', 'pl').replace(/\s/g, ' ')).toBe(expected);
  });

  it('shows a starting price even for a single price', () => {
    const range = { priceFromGrosze: 12000, priceToGrosze: 14000 };
    expect(servicePriceText(range, 'PLN', 'pl', 'od {price}').replace(/\s/g, ' ')).toBe(
      'od 120 zł',
    );
    expect(
      servicePriceText(
        { priceFromGrosze: 9950, priceToGrosze: 9950 },
        'PLN',
        'pl',
        'od {price}',
      ).replace(/\s/g, ' '),
    ).toBe('od 99,50 zł');
  });

  it('address from the parts the salon filled in', () => {
    const salon = {
      name: 'Gestalt',
      slug: 'gestalt',
      addressLine: 'ul. Prosta 1',
      city: 'Warszawa',
      postalCode: '00-001',
      phone: null,
    };
    expect(salonAddress(salon)).toBe('ul. Prosta 1, Warszawa');
    expect(salonAddress({ ...salon, addressLine: ' ' })).toBe('Warszawa');
  });

  it('groups visits by day and keeps the order the API sent', () => {
    const groups = groupByDay([
      visit('a', '2026-11-12'),
      visit('b', '2026-11-12'),
      visit('c', '2026-11-10'),
    ]);
    expect(groups.map((g) => [g.date, g.items.map((i) => i.id)])).toEqual([
      ['2026-11-12', ['a', 'b']],
      ['2026-11-10', ['c']],
    ]);
    expect(groupByDay([])).toEqual([]);
  });
});

describe('visit card', () => {
  it('shows the change deadline in the salon’s time zone', () => {
    // 13:30 UTC = 14:30 in Warsaw (winter time).
    const text = formatMoment('2026-11-10T13:30:00.000Z', 'Europe/Warsaw', 'pl');
    expect(text).toContain('10 listopada');
    expect(text).toContain('14:30');
  });

  it.each([
    ['2026-03-29T00:59:00Z', '29 marca', '01:59'],
    ['2026-03-29T01:00:00Z', '29 marca', '03:00'],
    ['2026-10-25T00:59:00Z', '25 października', '02:59'],
    ['2026-10-25T01:00:00Z', '25 października', '02:00'],
  ])('formats %s across the Warsaw clock change', (instant, date, time) => {
    const text = formatMoment(instant, 'Europe/Warsaw', 'pl');
    expect(text).toContain(date);
    expect(text).toContain(time);
  });

  it('cancel only while the salon allows it; after the deadline — call the salon', () => {
    const future = new Date(Date.now() + 86_400_000).toISOString();
    const base = { status: 'confirmed', canChange: true, end: future } as ClientAppointment;
    expect(visitActions(base)).toEqual({ cancel: true, move: true, tooLate: false });
    expect(visitActions({ ...base, canChange: false })).toEqual({
      cancel: false,
      move: false,
      tooLate: true,
    });
    expect(visitActions({ ...base, status: 'cancelled', canChange: false })).toEqual({
      cancel: false,
      move: false,
      tooLate: false,
    });
    const past = new Date(Date.now() - 3_600_000).toISOString();
    expect(visitActions({ ...base, status: 'completed', canChange: false, end: past })).toEqual({
      cancel: false,
      move: false,
      tooLate: false,
    });
  });
});

describe('change time', () => {
  const slot = (date: string, time: string, start: string): Slot =>
    ({ date, time, start, staffIds: ['k1'] }) as Slot;

  it('groups free times by day and leaves out the visit’s own time', () => {
    const slots = [
      slot('2026-11-10', '10:00', '2026-11-10T09:00:00.000Z'),
      slot('2026-11-10', '10:30', '2026-11-10T09:30:00.000Z'),
      slot('2026-11-12', '17:30', '2026-11-12T16:30:00.000Z'),
    ];
    const days = slotsByDay(slots, { start: '2026-11-10T09:00:00Z' });
    expect(days.map((d) => d.date)).toEqual(['2026-11-10', '2026-11-12']);
    expect(days[0]!.slots.map((s) => s.time)).toEqual(['10:30']);
    // The only free time of a day is the visit's own: that day is not offered.
    expect(slotsByDay([slots[0]!], { start: slots[0]!.start })).toEqual([]);
    expect(slotsByDay([])).toEqual([]);
  });

  it('keeps the other occurrence of the repeated Warsaw hour available to book', () => {
    const first = slot('2026-10-25', '02:30', '2026-10-25T02:30:00+02:00');
    const second = slot('2026-10-25', '02:30', '2026-10-25T02:30:00+01:00');
    expect(slotsByDay([first, second], { start: '2026-10-25T00:30:00Z' })).toEqual([
      { date: second.date, slots: [second] },
    ]);
    expect(nearestByStaff([second, first]).get('k1')).toBe(first);
  });

  it('ignores damaged availability entries and keeps valid times bookable', () => {
    const good = slot('2026-03-29', '03:00', '2026-03-29T01:00:00Z');
    const damaged = [
      null,
      { ...good, start: 'broken' },
      { ...good, date: '2026-02-30' },
      { ...good, time: '25:00' },
      { ...good, time: ['03:00'] },
      { ...good, staffIds: null },
      { ...good, staffIds: [] },
    ] as unknown as Slot[];
    expect(slotsByDay([...damaged, good])).toEqual([{ date: good.date, slots: [good] }]);
    expect(nearestByStaff([...damaged, good])).toEqual(
      new Map([
        [ANY_STAFF, good],
        ['k1', good],
      ]),
    );
    expect(slotsByDay(null as unknown as Slot[])).toEqual([]);
    expect(nearestByStaff(null as unknown as Slot[]).size).toBe(0);
  });

  it('day chips: short weekday and the day of the month, in the app language', () => {
    expect(dayChip('2026-11-10', 'pl')).toEqual({ weekday: 'wt.', day: '10' });
    expect(dayChip('2026-11-10', 'en').weekday).toBe('Tue');
    expect(dayChip('2026-11-01', 'en').day).toBe('1');
  });
});

describe('nearest free time of each specialist (task 12)', () => {
  const at = (date: string, time: string, staffIds: string[]): Slot =>
    ({ start: `${date}T${time}:00Z`, date, time, staffIds }) as Slot;
  const texts = DICTIONARIES.pl.book;
  const days = { today: '2026-11-04', tomorrow: '2026-11-05' };

  it('the first time of each one, whatever order the slots come in', () => {
    const first = nearestByStaff([
      at('2026-11-05', '09:00', ['kasia', 'ola']),
      at('2026-11-04', '14:30', ['kasia']),
      at('2026-11-06', '12:00', ['alex']),
    ]);
    expect(first.get('kasia')?.time).toBe('14:30');
    expect(first.get('ola')?.date).toBe('2026-11-05');
    expect(first.get('alex')?.date).toBe('2026-11-06');
    expect(first.get(ANY_STAFF)?.time).toBe('14:30');
    expect(first.has('nobody')).toBe(false);
  });

  it('today, tomorrow, a later day or nothing in 3 weeks', () => {
    expect(nearestText(at('2026-11-04', '14:30', []), days, texts, 'pl')).toBe(
      'Dziś wolne od 14:30',
    );
    expect(nearestText(at('2026-11-05', '09:00', []), days, texts, 'pl')).toBe(
      'Jutro wolne od 09:00',
    );
    expect(nearestText(at('2026-11-06', '12:00', []), days, texts, 'pl')).toMatch(
      /^Najbliższy wolny termin: .*6.*, 12:00$/,
    );
    expect(nearestText(undefined, days, texts, 'pl')).toBe(
      'Brak wolnych terminów w najbliższych 3 tygodniach',
    );
    expect(nearestText(at('2026-11-04', '14:30', []), days, DICTIONARIES.en.book, 'en')).toBe(
      'Free today from 14:30',
    );
  });
});

describe('formatDate (task 80j)', () => {
  it("shows the date in the salon's time zone, with the year", () => {
    // 23:30 UTC is already the next day in Warsaw.
    expect(formatDate('2027-02-08T23:30:00.000Z', 'Europe/Warsaw', 'pl')).toBe('9 lutego 2027');
    expect(formatDate('2027-02-08T23:30:00.000Z', 'Europe/Warsaw', 'en')).toBe('9 February 2027');
  });
});

describe('"Twoje wizyty" (task 293)', () => {
  it('visits, salons, since when and what was paid, per currency', () => {
    const lines = visitSummaryLines(
      {
        completed: 3,
        salons: 2,
        firstVisitAt: '2027-02-08T23:30:00.000Z',
        spent: [
          { currency: 'PLN', amountGrosze: 18000, visits: 2 },
          { currency: 'EUR', amountGrosze: 2500, visits: 1 },
        ],
      },
      DICTIONARIES.pl.visits,
      'pl',
      'Europe/Warsaw',
    );
    expect(lines.visits).toBe('Odbyte wizyty: 3 · w salonach: 2 · od 9 lutego 2027');
    expect(lines.spent).toMatch(/^Zapłacono łącznie: 180\s?zł \+ 25,00\s?€$/);
  });

  it.each([
    ['pl', 'Odbyte wizyty', 'w salonach'],
    ['uk', 'Візитів, що відбулися', 'салонів'],
    ['ru', 'Состоявшихся визитов', 'салонов'],
  ] as const)(
    'formats visit and salon counts with the existing %s labels',
    (locale, visits, salons) => {
      for (const n of [0, 1, 2, 5, 12, 21, 22]) {
        const summary = { completed: n, salons: n, firstVisitAt: null, spent: [] };
        const expected = n > 1 ? `${visits}: ${n} · ${salons}: ${n}` : `${visits}: ${n}`;
        expect(visitSummaryLines(summary, DICTIONARIES[locale].visits, locale)).toEqual({
          visits: expected,
          spent: null,
        });
      }
    },
  );

  it('one salon and nothing paid: no salon count, no total', () => {
    const lines = visitSummaryLines(
      { completed: 1, salons: 1, firstVisitAt: '2027-02-08T10:00:00.000Z', spent: [] },
      DICTIONARIES.en.visits,
      'en',
      'Europe/Warsaw',
    );
    expect(lines).toEqual({ visits: 'Visits so far: 1 · since 8 February 2027', spent: null });
  });
});

describe('history by salon (task 298)', () => {
  it('every salon once, in the order of the visits', () => {
    const at = (id: string, slug: string, name: string) =>
      ({ id, salon: { slug, name } }) as ClientAppointment;
    expect(
      salonsOf([
        at('a', 'bema', 'Barber Bema'),
        at('b', 'mokotow', 'Mokotów'),
        at('c', 'bema', 'X'),
      ]),
    ).toEqual([
      { slug: 'bema', name: 'Barber Bema' },
      { slug: 'mokotow', name: 'Mokotów' },
    ]);
    expect(salonsOf([])).toEqual([]);
  });
});
