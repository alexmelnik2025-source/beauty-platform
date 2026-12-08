import { expect, it } from '@jest/globals';
import { calendarVisit } from '../src/calendarVisit';
import { pl } from '../src/locales/pl';

const visit = {
  status: 'confirmed' as const,
  start: '2026-12-08T09:00:00Z',
  end: '2026-12-08T10:00:00Z',
  paidAt: null,
  awaitingApproval: false,
  wishes: { drink: 'tea' as const, mood: null, note: 'private' },
};
it('uses the visit interval, approval and payment to paint the block', () => {
  const now = Date.parse(visit.start);
  expect(calendarVisit(visit, pl, now - 1).style.backgroundColor).toBe('#fff');
  expect(calendarVisit(visit, pl, now).style.backgroundColor).toBe('#191919');
  expect(calendarVisit(visit, pl, Date.parse(visit.end)).current).toBe(false);
  expect(calendarVisit({ ...visit, awaitingApproval: true }, pl, now)).toMatchObject({
    style: { backgroundColor: '#fff0df' },
    hint: pl.day.newVisitHint,
  });
  expect(calendarVisit({ ...visit, paidAt: visit.start }, pl, now).style.backgroundColor).toBe(
    '#ecebe7',
  );
  expect(calendarVisit(visit, pl, now).hint).toBe(pl.visit.drink.tea);
});
