import { expect, it } from 'vitest';
import type { SalonReviews } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import {
  confirmedReply,
  REPLY_LIMIT,
  replyProblem,
  reviewSummary,
  staffReviewChip,
  type Review,
} from '../src/reviews';

const t = DICTIONARIES.en;

it('hides a stale average after the last review disappears', () => {
  expect(reviewSummary({ count: 0, average: 5 }, t, 'en')).toBe(t.reviews.none);
});

it.each([0.99, 5.01])('rejects average %s before rounding it into the valid range', (average) => {
  const stats = { count: 3, average };
  expect(reviewSummary(stats, t, 'en')).toBe(t.reviews.none);
  expect(staffReviewChip({ ...stats, staffId: 's', displayName: 'Anna' }, 'en')).toBe('Anna (3)');
});

it('counts long internal whitespace towards the reply limit', () => {
  const padding = ' \n'.repeat(10000);
  expect(replyProblem(padding + 'ab' + padding)).toBeNull();
  expect(replyProblem('a' + padding + 'b')).toBe('tooLong');
});

it('requires the complete reply and preserves the full client text when confirming it', async () => {
  const text = 'Great visit!\n'.repeat(10000);
  const reply = 'a'.repeat(REPLY_LIMIT - 1) + '!';
  const read = async (value: string) =>
    ({ items: [{ id: 'r', text, reply: value } as Review], nextBefore: null }) as SalonReviews;

  expect(await confirmedReply(() => read(reply.slice(0, -1)), 'r', reply)).toBeUndefined();
  const confirmed = await confirmedReply(() => read(reply), 'r', reply);
  expect(confirmed?.text).toBe(text);
});

it('does not confirm a reply from a row without an id when the target row lacks the reply', async () => {
  const items: Partial<Review>[] = [{ reply: 'Thanks' }, { id: 'r' }];
  const page = { items } as SalonReviews;
  expect(await confirmedReply(async () => page, 'r', 'Thanks')).toBeUndefined();
});
