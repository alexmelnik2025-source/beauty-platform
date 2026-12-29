import { expect, it } from 'vitest';
import type { SalonReviews } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import {
  appendReviews,
  readReview,
  reviewLine,
  reviewSummary,
  serviceReviewChip,
  stars,
  type Review,
} from '../src/reviews';

const review = {
  id: 'r',
  customerName: 'Anna',
  serviceName: 'Broda',
  staffName: 'Kasia',
  text: 'OK',
} as Review;

it('keeps reviews without ratings but ignores empty rows and repeated ids', () => {
  const items = [null, {}, review, review] as Review[];
  expect(appendReviews([], items)).toEqual([review]);
  expect(appendReviews([review], undefined)).toEqual([review]);
});

it('can verify a reply past a page without items', async () => {
  const items = [null, review] as Review[];
  const read = async (before?: string) => {
    const page: Partial<SalonReviews> = before ? { items } : { nextBefore: 'older' };
    return page as SalonReviews;
  };
  expect(await readReview(read, review.id)).toBe(review);
});

it('keeps five empty positions when the server omits the rating', () => {
  expect(stars(review.rating)).toBe('☆☆☆☆☆');
});

it.each(['pl', 'en', 'uk', 'ru'] as const)('avoids invalid averages in %s', (locale) => {
  const t = DICTIONARIES[locale];
  expect(reviewSummary({ count: 1, average: NaN }, t, locale)).toBe(t.reviews.none);
  expect(reviewSummary({ count: 1, average: 0 }, t, locale)).toBe(t.reviews.none);
});

it('keeps the service name and count without an empty star label', () => {
  expect(serviceReviewChip({ serviceId: 's', name: 'Broda', count: 2, average: null }, 'pl')).toBe(
    'Broda (2)',
  );
});

const line = (visitStartAt: string) =>
  reviewLine({ ...review, visitStartAt }, DICTIONARIES.pl, 'pl', 'Europe/Warsaw');

it.each(['2026-03-29', '2026-03-29T23:30:00', '2026-02-29T10:00:00Z'])(
  'omits an ambiguous or impossible visit time %s',
  (value) => {
    expect(line(value)).toBe('Anna · Broda u Kasia');
  },
);

it('uses the Warsaw offset on each side of the spring clock change', () => {
  expect(line('2026-03-28T22:30:00Z')).toBe('Anna · Broda u Kasia · 28 mar 2026');
  expect(line('2026-03-29T23:30:00+01:00')).toBe('Anna · Broda u Kasia · 30 mar 2026');
});
