import { expect, it, vi } from 'vitest';
import type { SalonReviews } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import {
  confirmedReply,
  reviewLine,
  reviewSummary,
  withReviewReply,
  type Review,
} from '../src/reviews';

const review = { id: 'r', customerName: 'Anna', reply: null } as Review;
const emptyPage: SalonReviews = {
  enabled: true,
  count: 1,
  average: 5,
  stars: [0, 0, 0, 0, 1],
  unanswered: 0,
  staff: [],
  services: [],
  items: [],
  nextBefore: 'older',
};
const answered = { ...review, reply: 'Thanks' };

it.each([
  ['pl', '4,5', 'opinie'],
  ['en', '4.5', 'reviews'],
  ['uk', '4,5', 'відгуків'],
  ['ru', '4,5', 'отзывов'],
] as const)(
  'uses the fixed count label and local decimal separator in %s',
  (locale, average, label) => {
    const t = DICTIONARIES[locale];
    expect(reviewSummary({ count: 0, average: null }, t, locale)).toBe(t.reviews.none);
    for (const count of [1, 2, 5, 11, 12, 13, 14, 22]) {
      expect(reviewSummary({ count, average: 4.5 }, t, locale)).toBe(
        `★ ${average} · ${label}: ${count}`,
      );
    }
  },
);

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'keeps only available details in a partial review in %s',
  (locale) => {
    const line = (fields: Partial<Review>) =>
      reviewLine({ ...review, ...fields }, DICTIONARIES[locale], locale, 'Europe/Warsaw');
    expect(line({ serviceName: 'Cut' })).toBe('Anna · Cut');
    expect(line({ staffName: 'Kasia' })).toBe('Anna · Kasia');
    expect(line({ serviceName: ' ', staffName: '' })).toBe('Anna');
  },
);

it('restarts verification after a failed read and follows an empty page', async () => {
  const read = vi
    .fn<(before?: string) => Promise<SalonReviews>>()
    .mockResolvedValueOnce(emptyPage)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(emptyPage)
    .mockResolvedValueOnce({ ...emptyPage, items: [answered], nextBefore: null });
  await expect(confirmedReply(read, 'r', 'Thanks')).rejects.toThrow('offline');
  await expect(confirmedReply(read, 'r', 'Thanks')).resolves.toBe(answered);
  expect(read.mock.calls).toEqual([[undefined], ['older'], [undefined], ['older']]);
});

it('stops at a repeated cursor without confirming a deletion from a missing reply', async () => {
  const read = vi.fn(async () => emptyPage);
  expect(await confirmedReply(read, 'r', null)).toBeUndefined();
  expect(read).toHaveBeenCalledTimes(2);
  expect(
    await confirmedReply(async () => ({ items: [{ id: 'r' }] }) as SalonReviews, 'r', null),
  ).toBeUndefined();
});

it('ignores a page without items when applying a retried reply', () => {
  expect(withReviewReply({} as SalonReviews, answered, false)).toBeUndefined();
});

it('skips missing rows when applying the same reply twice', () => {
  const page = { items: [null, review], unanswered: 1 } as SalonReviews;
  const updated = withReviewReply(page, answered, false);
  expect(updated).toEqual({ items: [answered], unanswered: 0 });
  expect(withReviewReply(updated!, answered, false)).toEqual(updated);
});
