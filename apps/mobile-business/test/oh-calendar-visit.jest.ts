import { expect, it } from '@jest/globals';
import { calendarVisit } from '../src/calendarVisit';
import { visitCount } from '../src/screens/calendarHeaderWords';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { dayReportWords } from '../src/screens/dayReportWords';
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
  expect(calendarVisit(visit, pl, now - 1).style.backgroundColor).toBe('#ffffff');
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

it('formats the calendar count in the six header languages, including teens and compound counts', () => {
  expect(visitCount(1, 'en')).toBe('1 visit');
  expect(visitCount(2, 'sq')).toBe('2 vizita');
  expect(visitCount(3, 'tr')).toBe('3 randevu');
  expect(visitCount(3, 'ru')).toBe('3 визита');
  expect(visitCount(11, 'ru')).toBe('11 визитов');
  expect(visitCount(21, 'uk')).toBe('21 візит');
  expect(visitCount(21, 'pl')).toBe('21 wizyt');
  expect(visitCount(22, 'pl')).toBe('22 wizyty');
  expect(visitCount(112, 'pl')).toBe('112 wizyt');
});

it.each(LOCALES)('names the visit state in %s without losing the drink hint', (locale) => {
  const t = DICTIONARIES[locale];
  const absent = calendarVisit({ ...visit, status: 'no_show' }, t);
  const completed = calendarVisit({ ...visit, status: 'completed' }, t);
  expect(absent.marker?.label).toBe(t.visit.status.no_show);
  expect(completed.marker?.label).toBe(
    t.visit.status.completed + ' · ' + dayReportWords[locale].unpaid,
  );
  expect(completed.hint).toBe(t.visit.drink.tea);
  expect(calendarVisit(visit, t, Date.parse(visit.end)).marker).toBeUndefined();
});
