import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { TimeAlternatives } from '../src/api';
import { LANGUAGE_NAMES, DICTIONARIES } from '../src/i18n';
import { LostTime } from '../src/screens/booking/LostTime';
import { lostWords } from '../src/screens/booking/lostWords';
import { guestWords } from '../src/screens/booking/guestWords';
import { summaryWords } from '../src/screens/booking/summaryWords';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/SalonPhotos', () => ({ PhotoThumbnail: () => null }));

const time = (date: string, at: string, staffId = 'anna', staffName = 'Anna') => ({
  start: `${date}T${at}:00Z`,
  date,
  time: at,
  priceGrosze: 14000,
  discountPercent: null,
  staffId,
  staffName,
  durationMinutes: 60,
});
const found = {
  today: '2030-01-14',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  lost: { start: '2030-01-15T16:15:00Z', date: '2030-01-15', time: '17:15' },
  stillFree: false,
  nearest: [time('2030-01-15', '16:30')],
  sameHour: [
    {
      staffId: 'jan',
      name: 'Jan',
      photoUrl: null,
      rating: 4.8,
      reviewCount: 47,
      times: [time('2030-01-15', '17:15')],
    },
  ],
} as unknown as TimeAlternatives;
const html = (extra: Partial<TimeAlternatives> = {}, staff = true) =>
  renderToStaticMarkup(
    createElement(LostTime, {
      t: DICTIONARIES.pl,
      locale: 'pl',
      found: { ...found, ...extra },
      service: 'Strzyżenie',
      staff: staff ? { id: 'anna', name: 'Anna' } : undefined,
      busy: false,
      onPick: () => {},
      onAll: () => {},
      children: null,
    }),
  );

it('names the same day, the hour with others, their price and rating, and the waiting list', () => {
  const page = html();
  expect(page).toContain('Anna, tego samego dnia');
  expect(page).toContain('O 17:15 u innych');
  expect(page).toContain('4,8');
  expect(page).toMatch(/140\szł/);
  expect(page).toContain('Tylko Anna, 17:15?');
  expect(page).not.toContain(lostWords.pl.stillFree);
});

it('says the day when the nearest time is on another one, and who when nobody was chosen', () => {
  const page = html({ nearest: [time('2030-01-16', '10:00')] }, false);
  expect(page).toContain('najbliższe terminy');
  expect(page).toMatch(/16 · 10:00/);
  expect(page).toContain('>Anna<');
});

it('a time given back meanwhile comes first; empty groups have no headings', () => {
  const page = html({ stillFree: true, nearest: [], sameHour: [] });
  expect(page).toContain(lostWords.pl.stillFree);
  expect(page).not.toContain('u innych');
  expect(page).not.toContain('tego samego dnia');
});

it.each([
  ['lost', lostWords],
  ['guest', guestWords],
  ['summary', summaryWords],
] as const)('%s words: every language, no blank text, the same placeholders', (_, words) => {
  const marks = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
  expect(Object.keys(words).sort()).toEqual(Object.keys(LANGUAGE_NAMES).sort());
  for (const texts of Object.values(words) as Record<string, string>[])
    for (const [key, text] of Object.entries(words.pl)) {
      expect(texts[key]?.trim()).toBeTruthy();
      expect(marks(texts[key]!)).toEqual(marks(text));
    }
});
