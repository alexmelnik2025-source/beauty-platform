import { expect, it, vi } from 'vitest';
import { agoText } from '../src/baseStatus';
import { seriesDoneText } from '../src/blocks';
import { DICTIONARIES, fill } from '../src/i18n';
import { durationText } from '../src/services';

vi.mock('react-native', () => vi.importActual('react-native-web'));

const { pl, en, uk, ru } = DICTIONARIES;

it('shows hours, not grams, in Polish service durations', () => {
  expect(durationText(80, pl.services.units)).toBe('1 godz. 20 min');
});

it('states the one remaining 30-minute snooze in English', () => {
  expect(en.reminder.snooze).toBe('Remind me in 30 min (1 left)');
});

it.each([
  [pl, 'Dodane blokady: 1. Pominięto z powodu wizyt: 12.11.'],
  [en, 'Blocks added: 1. Skipped due to appointments: 12.11.'],
  [uk, 'Додано блокувань: 1. Пропущено через записи: 12.11.'],
  [ru, 'Добавлено блокировок: 1. Пропущено из-за записей: 12.11.'],
] as const)('distinguishes skipped appointment dates from free days (%#)', (t, expected) => {
  expect(seriesDoneText({ items: [{}], skippedDates: ['2026-11-12'] }, t)).toBe(expected);
});

it('counts two weekly blocks without using the wrong plural', () => {
  const made = { items: [{}, {}], skippedDates: [] };
  expect(seriesDoneText(made, uk)).toBe('Додано щотижневих блокувань: 2.');
  expect(seriesDoneText(made, ru)).toBe('Добавлено еженедельных блокировок: 2.');
});

it('shows the last-minute window up to the visit, including a one-hour limit', () => {
  const summary = (t: typeof en) => fill(t.happyHours.lastMinuteSummary, { hours: '1' });
  expect(summary(en)).toBe('Last Minute · up to 1 h before the visit');
  expect(summary(uk)).toBe('Знижка · до візиту не більше 1 год');
  expect(summary(ru)).toBe('Скидка · до визита не больше 1 ч');
});

it('labels a median booking lead time of one day without a plural after 1', () => {
  expect(fill(pl.reports.leadTime, { n: '1' })).toBe('Wyprzedzenie rezerwacji (dni) · mediana 1');
  expect(fill(en.reports.leadTime, { n: '1' })).toBe('Booking lead time (days) · median 1');
});

it('shows a one-day sync age in the same compact style as hours', () => {
  expect(agoText('2026-12-25T10:00Z', en, new Date('2026-12-26T10:00Z'))).toBe('1 d ago');
});

it('shows one estimated day of stock without a plural after 1', () => {
  expect(fill(en.products.lastsDays, { days: '1' })).toBe('Estimated days left: 1');
});
