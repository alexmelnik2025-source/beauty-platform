import { describe, expect, it } from 'vitest';
import { ClientApi, type TokenStore } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import {
  appendSalonReviews,
  salonReviewLine,
  salonReviewSummary,
  staffChip,
  starChips,
  starText,
  type SalonReview,
} from '../src/salonReviews';

const review = (id: string, patch: Partial<SalonReview> = {}): SalonReview => ({
  id,
  rating: 5,
  text: 'Najlepszy fade.',
  staffId: 'st-1',
  staffName: 'Kasia',
  serviceName: 'Strzyżenie',
  reply: null,
  repliedAt: null,
  createdAt: '2026-11-05T10:00:00.000Z',
  ...patch,
});

describe('reviews on the salon page of the client app (task 212)', () => {
  const pl = DICTIONARIES.pl;

  it.each([
    ['pl', 'Brak opinii'],
    ['en', 'No reviews'],
    ['uk', 'Немає відгуків'],
    ['ru', 'Нет отзывов'],
  ] as const)('uses a localized empty message without a rating summary in %s', (locale, empty) => {
    const t = DICTIONARIES[locale];
    expect(t.salonReviews.empty).toBe(empty);
    expect(salonReviewSummary({ enabled: true, count: 0, average: null }, t, locale)).toBeNull();
  });

  it('sums up the reviews only when there are some', () => {
    expect(salonReviewSummary({ enabled: true, count: 3, average: 4.7 }, pl, 'pl')).toBe(
      '★ 4,7 · opinie: 3',
    );
    expect(
      salonReviewSummary({ enabled: true, count: 3, average: 4.7 }, DICTIONARIES.en, 'en'),
    ).toBe('★ 4.7 · reviews: 3');
    expect(salonReviewSummary({ enabled: true, count: 0, average: null }, pl, 'pl')).toBeNull();
    expect(salonReviewSummary({ enabled: false, count: 0, average: null }, pl, 'pl')).toBeNull();
  });

  it('writes the chips, the line and the stars', () => {
    expect(staffChip({ staffId: 's', displayName: 'Ilya', count: 2, average: 5 }, 'pl')).toBe(
      'Ilya ★ 5,0 (2)',
    );
    expect(salonReviewLine(review('a'), 'pl')).toBe('Kasia · Strzyżenie · 5 lis 2026');
    expect(starText(4)).toBe('★★★★☆');
    // Task 381: the chips by stars — only stars with reviews, five first.
    expect(starChips([0, 1, 0, 3, 7], null)).toEqual([
      { rating: 5, label: '★ 5 (7)' },
      { rating: 4, label: '★ 4 (3)' },
      { rating: 2, label: '★ 2 (1)' },
    ]);
    expect(starChips([0, 0, 0, 0, 4], null)).toEqual([]);
    expect(starChips([0, 0, 0, 0, 4], 3)).toEqual([
      { rating: 5, label: '★ 5 (4)' },
      { rating: 3, label: '★ 3 (0)' },
    ]);
    expect(starText(7)).toBe('★★★★★');
  });

  it('adds an older page below without repeating a review', () => {
    const shown = [review('c'), review('b')];
    expect(appendSalonReviews(shown, [review('b'), review('a')]).map((r) => r.id)).toEqual([
      'c',
      'b',
      'a',
    ]);
  });

  it('shows the service and date when the staff name is missing', () => {
    expect(salonReviewLine(review('a', { staffName: '   ' }), 'pl')).toBe(
      'Strzyżenie · 5 lis 2026',
    );
  });

  it('orders reviews by date and keeps page order across ties without truncating text', () => {
    const text = 'Дякую! '.repeat(2000);
    const older = review('older', { createdAt: '2026-11-04T19:00:00Z' });
    const first = review('first', { text });
    const tied = review('tied', { createdAt: '2026-11-05T11:00:00+01:00' });
    const newest = review('newest', { createdAt: '2026-11-06T09:00:00Z' });

    expect(appendSalonReviews([], [])).toEqual([]);
    const shown = appendSalonReviews([], [older, first]);
    expect(shown.map((item) => item.id)).toEqual(['first', 'older']);
    const merged = appendSalonReviews(shown, [tied, newest, review('first')]);
    expect(merged.map((item) => item.id)).toEqual(['newest', 'first', 'tied', 'older']);
    expect(merged[1]?.text).toBe(text);
  });

  it('keeps the first occurrence within a page and leaves the loaded list intact', () => {
    const shown = [review('a')];
    const first = review('b', { text: null, reply: null });
    const page = [first, review('b'), review('a')];
    expect(appendSalonReviews(shown, page)).toEqual([shown[0], first]);
    expect(appendSalonReviews([], page)).toEqual([first, page[2]]);
    expect(appendSalonReviews(shown, [])).toEqual(shown);
    expect(shown).toEqual([review('a')]);
  });

  it('handles empty distributions, a selected empty rating and out-of-range scores', () => {
    expect(starChips([], null)).toEqual([]);
    expect(starChips([], 2)).toEqual([{ rating: 2, label: '★ 2 (0)' }]);
    expect(starText(-1)).toBe('☆☆☆☆☆');
    expect(starText(NaN)).toBe('☆☆☆☆☆');
    expect(starText(3.5)).toBe('★★★★☆');
    expect(salonReviewSummary({ enabled: false, count: 3, average: 4 }, pl, 'pl')).toBeNull();
    expect(salonReviewSummary({ enabled: true, count: 0, average: 4 }, pl, 'pl')).toBeNull();
  });

  it('asks the public reviews of the salon, by specialist and page', async () => {
    const calls: string[] = [];
    const store: TokenStore = { get: async () => null, set: async () => undefined };
    const api = new ClientApi('https://api.example', store, async (url) => {
      calls.push(String(url));
      return new Response(
        JSON.stringify({
          enabled: true,
          count: 0,
          average: null,
          stars: [0, 0, 0, 0, 0],
          staff: [],
          items: [],
          nextBefore: null,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    await api.salonReviews('gestalt bema');
    await api.salonReviews('gestalt', { staffId: 's-1', before: 'r-9' });
    await api.salonReviews('gestalt', { rating: 4 });
    expect(calls).toEqual([
      'https://api.example/v1/public/locations/gestalt%20bema/reviews',
      'https://api.example/v1/public/locations/gestalt/reviews?staffId=s-1&before=r-9',
      'https://api.example/v1/public/locations/gestalt/reviews?rating=4',
    ]);
  });
});
