import { expect, it, vi } from 'vitest';
import { homeDistrict } from '../src/screens/home/homeDistrict.native';
import { reviewCount } from '../src/screens/homeWords';
import {
  asksWishes,
  drinkChoices,
  NO_WISHES,
  wishesToSend,
  type WishQuestions,
} from '../src/wishes';

const lookup = vi.hoisted(() => vi.fn());
vi.mock('expo-location', () => ({ reverseGeocodeAsync: lookup }));

it('keeps the note question when the drink list is missing', () => {
  const questions = { mood: false, note: true } as WishQuestions;
  expect(asksWishes(questions)).toBe(true);
  expect(drinkChoices(questions)).toEqual([]);
  expect(wishesToSend({ ...NO_WISHES, note: ' Quiet ', drink: 'tea' }, questions)).toEqual({
    ...NO_WISHES,
    note: 'Quiet',
  });
});

it('keeps a truncated note trimmed on the first send', () => {
  const prefix = 'x'.repeat(198);
  const draft = { ...NO_WISHES, note: prefix + ' 🙂' };
  expect(wishesToSend(draft, { mood: false, note: true, drinks: [] }).note).toBe(prefix);
});

const place = { latitude: 52.23, longitude: 21.01 };
it('uses the first nonblank address without mixing results', async () => {
  lookup.mockResolvedValueOnce([
    { city: ' ', district: null },
    { city: ' Warszawa ', district: 'Wola' },
    { city: 'Other' },
  ]);
  await expect(homeDistrict(place)).resolves.toBe('Warszawa, Wola');
});

it('shows the city once when the district only differs in case', async () => {
  lookup.mockResolvedValueOnce([{ city: 'Łódź', district: ' ŁÓDŹ ' }]);
  await expect(homeDistrict(place)).resolves.toBe('Łódź');
});

it('omits negative review totals on salon cards', () => {
  expect(reviewCount('pl', -1)).toBe('');
});

it.each([
  ['pl', 'opinii opinia opinie opinii opinii opinii opinii opinii opinii opinie'],
  ['en', 'reviews review reviews reviews reviews reviews reviews reviews reviews reviews'],
  ['uk', 'відгуків відгук відгуки відгуків відгуків відгуків відгуків відгуків відгук відгуки'],
  ['ru', 'отзывов отзыв отзыва отзывов отзывов отзывов отзывов отзывов отзыв отзыва'],
] as const)('uses the correct review forms in %s', (locale, forms) => {
  const words = forms.split(' ');
  [0, 1, 2, 5, 11, 12, 13, 14, 21, 22].forEach((n, i) =>
    expect(reviewCount(locale, n)).toBe(n + ' ' + words[i]),
  );
});
