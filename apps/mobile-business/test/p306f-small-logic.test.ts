import { expect, it } from 'vitest';
import { matchesProductSearch } from '../src/barcode';
import { calendarVisit } from '../src/calendarVisit';
import { dayPlanText } from '../src/dayPlan';
import { pl } from '../src/locales/pl';
import { wishLines } from '../src/wishes';

const visit = {
  status: 'confirmed' as const,
  start: '2026-10-25T02:45:00+02:00',
  end: '2026-10-25T02:15:00+01:00',
  paidAt: null,
  awaitingApproval: false,
  wishes: { drink: 'tea' as const, mood: null, note: null },
};

it('finds a valid barcode even when the product name is missing', () => {
  expect(matchesProductSearch(JSON.parse('{"barcode":"ABC-123"}'), 'abc-123')).toBe(true);
});

it('ignores grouping separators in a search for a 32-digit code', () => {
  const barcode = '01234567'.repeat(4);
  expect(
    matchesProductSearch({ name: 'Wax', barcode }, '01234567-01234567-01234567-01234567'),
  ).toBe(true);
});

it('keeps only named reservations and falls back to the drink when none remain', () => {
  const reservedProducts = JSON.parse('[null, {}, {"name":" "}, {"name":"Wax"}]');
  expect(calendarVisit({ ...visit, reservedProducts }, pl).hint).toBe(pl.day.reserveHint + ': Wax');
  expect(calendarVisit({ ...visit, reservedProducts: reservedProducts.slice(0, 3) }, pl).hint).toBe(
    pl.visit.drink.tea,
  );
});

it('ignores inherited keys in drink answers', () => {
  expect(
    calendarVisit({ ...visit, wishes: JSON.parse('{"drink":"constructor"}') }, pl).hint,
  ).toBeUndefined();
});

it.each(['  ', '\u200b'])(
  'keeps the standard drink when the menu name is invisible (%j)',
  (drinkName) => {
    const wishes = { ...visit.wishes, drinkName };
    expect.soft(wishLines(wishes, pl.visit)).toEqual(['🍵 ' + pl.visit.drink.tea]);
    expect(calendarVisit({ ...visit, wishes }, pl).hint).toBe(pl.visit.drink.tea);
  },
);

it('uses absolute instants across the repeated hour', () => {
  expect(calendarVisit(visit, pl, Date.parse('2026-10-25T01:00:00Z')).current).toBe(true);
  expect(calendarVisit(visit, pl, Date.parse(visit.end)).current).toBe(false);
});

it('does not announce a salon closure when a specialist is missing from the roster', () => {
  const block = {
    id: 'b',
    start: '09:00',
    end: '10:00',
    staffId: 's1',
    staff: null,
    reason: 'Break',
    seriesId: null,
  };
  const text = dayPlanText(
    {
      salon: 'S',
      title: 'Monday',
      visits: [],
      working: [],
      blocks: [block, { ...block, id: 'c', staffId: null }],
    },
    {
      ...pl.day,
      blocks: pl.blocks.title,
      wholeSalon: pl.blocks.wholeSalon,
      awaitingApproval: pl.visit.awaitingApproval,
    },
  );
  expect(text.split('\n').slice(-2)).toEqual([
    '09:00–10:00 · ? — Break',
    '09:00–10:00 · ' + pl.blocks.wholeSalon + ' — Break',
  ]);
});
