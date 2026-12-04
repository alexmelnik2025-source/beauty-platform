import { expect, it, vi } from 'vitest';
import { ClientApi } from '../src/api';
import {
  asksWishes,
  drinkChoices,
  NO_WISHES,
  wishesToSend,
  type WishQuestions,
} from '../src/wishes';

const menu = [{ id: 'cola', name: 'Cola', photoUrl: '/v1/public/photos/cola' }];
const questions: WishQuestions = { mood: false, note: false, drinks: [], drinkMenu: menu };

it('offers a custom-only menu, and avoids duplicate legacy options in a migrated menu', () => {
  expect(asksWishes(questions)).toBe(true);
  expect(drinkChoices({ ...questions, drinks: ['coffee'] })).toEqual(['none']);
  expect(asksWishes({ ...questions, drinkMenu: [] })).toBe(false);
});

it('sends only an offered drink ID or the explicit no-drink answer', () => {
  const selected = { ...NO_WISHES, drinkId: 'cola', drinkName: 'Cola', drinkPhotoUrl: '/old' };
  expect(wishesToSend(selected, questions)).toEqual({ ...NO_WISHES, drinkId: 'cola' });
  expect(wishesToSend(selected, { ...questions, drinkMenu: [] })).toEqual(NO_WISHES);
  expect(wishesToSend({ ...NO_WISHES, drink: 'none' }, questions)).toEqual({
    ...NO_WISHES,
    drink: 'none',
  });
});

it.each([true, false])('sends the explicitly chosen review visibility (%s)', async (onlySalon) => {
  const request = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({}));
  const api = new ClientApi(
    'https://api.test',
    { get: async () => 'session', set: async () => {} },
    request,
  );
  await api.restore();
  await api.writeReview('visit', 4, 'Uwagi', onlySalon);
  const [url, init] = request.mock.calls.at(-1)!;
  expect(url).toBe('https://api.test/v1/client/appointments/visit/review');
  expect(init?.method).toBe('PUT');
  expect(JSON.parse(String(init?.body))).toEqual({ rating: 4, text: 'Uwagi', private: onlySalon });
});
