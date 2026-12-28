import { expect, it } from 'vitest';
import { DICTIONARIES } from '../src/i18n';
import { openingRows, openStatus, specialtyText, serviceGroups } from '../src/salon';
import { applyReviewPage, salonReviewSummary, staffChip, starChips } from '../src/salonReviews';

// Simulate JSON responses missing fields required by the generated types.
const response = (data: unknown) => JSON.parse(JSON.stringify(data));
const now = { date: '2026-12-28', weekday: 1, minute: 600 };
const shift = { start: '09:00', end: '12:00' };
const openingHours = [{ weekday: 1, intervals: [shift] }];

it('uses weekly hours when today has no interval field, but respects an explicit closure', () => {
  const status = (intervals?: unknown[]) =>
    openStatus(response({ openingHours, todayHours: { date: now.date, intervals } }), now);
  expect(status()).toEqual({ kind: 'open', until: '12:00' });
  expect(status([])).toEqual({ kind: 'opensLater', inDays: 7, weekday: 1, at: '09:00' });
});

it('ignores incomplete shifts in both the table and the next opening', () => {
  const salon = response({
    openingHours: [{ weekday: 1 }, { weekday: 2, intervals: [null, { start: '07:00' }, shift] }],
    todayHours: { date: now.date, intervals: [] },
  });
  expect(openStatus(salon, now)).toEqual({
    kind: 'opensLater',
    inDays: 1,
    weekday: 2,
    at: '09:00',
  });
  expect(
    openingRows(salon, 'en')
      .slice(0, 2)
      .map((row) => row.hours),
  ).toEqual([null, '09:00–12:00']);
});

it('keeps uncategorized services when a category is missing', () => {
  const cut = { id: 'cut', categoryId: 'old' };
  expect(serviceGroups(response({ categories: [null], services: [null, cut] }))).toEqual([
    { id: null, name: null, services: [cut] },
  ]);
});

it('keeps the custom specialty without a list of trades', () => {
  expect(specialtyText(response({ customSpecialty: 'Barber' }), DICTIONARIES.en.specialty)).toBe(
    'Barber',
  );
});

it.each([{ count: 3 }, { average: 4.5 }])('omits an incomplete summary %j', (fields) => {
  expect(
    salonReviewSummary(response({ enabled: true, ...fields }), DICTIONARIES.en, 'en'),
  ).toBeNull();
});

it('does not print NaN for a specialist without an average', () => {
  expect(staffChip(response({ displayName: 'Anna', count: 2 }), 'en')).toBe('Anna (2)');
});

it.each([null, undefined])('hides filters without star counts (%s)', (stars) => {
  expect(starChips(stars as unknown as number[], null)).toEqual([]);
});

it('keeps earlier reviews when a later page has no items or cursor', () => {
  const first = response({ id: 'first', rating: 5 });
  expect(applyReviewPage([first], response({}), 'cursor')).toEqual({ items: [first], next: null });
});

it('skips missing reviews and blank ids without losing the following review', () => {
  const last = { id: 'last', rating: 4 };
  expect(
    applyReviewPage([], response({ items: [null, { id: ' ' }, last], nextBefore: ' ' })),
  ).toEqual({ items: [last], next: null });
});

it('shows only complete shifts in the weekly table', () => {
  const salon = response({
    openingHours: [{ weekday: 1, intervals: [{ start: '08:00' }, shift] }],
  });
  expect(openingRows(salon, 'en')[0]?.hours).toBe('09:00–12:00');
});

it('does not advertise a future opening without a closing time', () => {
  const salon = response({
    openingHours: [],
    todayHours: { date: now.date, intervals: [{ start: '11:00' }] },
  });
  expect(openStatus(salon, now)).toEqual({ kind: 'closed' });
});

it('shows the specialist name without a missing count', () => {
  expect(staffChip(response({ displayName: 'Anna', average: null }), 'en')).toBe('Anna');
});

it('treats a blank cursor as the last page', () => {
  expect(applyReviewPage([], { items: [], nextBefore: ' ' }).next).toBeNull();
});
