import { expect, it } from 'vitest';
import { appendSalonReviews, type SalonReview } from '../src/salonReviews';

it('keeps the first copy and page order when a retried page overlaps and repeats IDs', () => {
  const first: SalonReview = {
    id: 'one',
    rating: 5,
    createdAt: '2026-12-01T10:00:00Z',
    text: 'First review',
    staffId: 'st-1',
    staffName: 'Ewa',
    serviceName: 'Haircut',
    reply: null,
    repliedAt: null,
  };
  const second = { ...first, id: 'two', text: 'Second review' };
  const page = [{ ...first, text: null }, second, second];
  const shown = [first];
  const loaded = appendSalonReviews(shown, page);
  expect(appendSalonReviews(loaded, page)).toEqual([first, second]);
  expect(shown).toEqual([first]);
});
