import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { Slot } from '../src/api';
import { handyFirst, handyWords } from '../src/handyTimes';
import { DICTIONARIES, LANGUAGE_NAMES } from '../src/i18n';
import { SlotList } from '../src/screens/booking/SlotList';

vi.mock('react-native', () => vi.importActual('react-native-web'));

const slot = (time: string, handy?: boolean): Slot => ({
  start: `2030-01-15T${time}:00Z`,
  date: '2030-01-15',
  time,
  staffIds: ['anna'],
  discountPercent: null,
  ...(handy === undefined ? {} : { handy }),
});
const t = DICTIONARIES.pl;
const html = (slots: Slot[]) =>
  renderToStaticMarkup(
    createElement(SlotList, {
      slots,
      slotPrices: new Map(),
      locale: 'pl',
      currency: 'PLN',
      t,
      busy: false,
      holdingSlot: null,
      pickTime: () => {},
    }),
  );
const shownTimes = (page: string) => [...page.matchAll(/>(\d\d:\d\d)</g)].map((match) => match[1]);

it('puts up to three handy times first and every other below', () => {
  const page = html([
    ...[slot('09:00', true), slot('09:15'), slot('10:00', true), slot('15:00', true)],
    ...[slot('18:00', true), slot('18:15')],
  ]);
  expect(shownTimes(page)).toEqual(['09:00', '10:00', '15:00', '09:15', '18:00', '18:15']);
  expect(page.indexOf('Polecane godziny')).toBeLessThan(page.indexOf('>09:00<'));
  expect(page.indexOf('Inne godziny')).toBeGreaterThan(page.indexOf('>15:00<'));
});

it('only handy times: no empty heading', () => {
  expect(html([slot('09:00', true)])).not.toContain('Inne godziny');
});

it('without the mark the day stays in its parts', () => {
  const page = html([slot('09:00'), slot('15:00')]);
  expect(page).toContain(t.book.morning);
  expect(page).toContain(t.book.afternoon);
  expect(page).not.toContain('Polecane godziny');
  expect(handyFirst([slot('09:00', false)])).toBeNull();
});

it('has the headings in every language', () => {
  expect(Object.keys(handyWords).sort()).toEqual(Object.keys(LANGUAGE_NAMES).sort());
});
