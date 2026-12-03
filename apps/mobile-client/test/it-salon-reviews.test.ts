import { expect, it } from 'vitest';
import { serviceGroups } from '../src/salon';
import { applyReviewPage, type SalonReview } from '../src/salonReviews';

it('groups services in one pass, keeping salon order and uncategorized services last', () => {
  const categories = Array.from({ length: 30 }, (_, i) => ({ id: String(i), name: 'Group ' + i }));
  let categoryReads = 0;
  const services = Array.from({ length: 90 }, (_, i) => ({
    id: 's' + i,
    name: 'Service ' + i,
    get categoryId() {
      categoryReads++;
      return i === 0 ? 'removed' : String(i % 30);
    },
    description: null,
    wishPhotos: false,
    priceGrosze: 9000,
    priceFromGrosze: 9000,
    priceToGrosze: 9000,
    durationMinutes: 45,
    durationFromMinutes: 45,
    durationToMinutes: 45,
  }));
  const groups = serviceGroups({ categories, services });
  expect(groups.map(({ id }) => id)).toEqual([...categories.map(({ id }) => id), null]);
  expect(groups[0]?.services.map(({ id }) => id)).toEqual(['s30', 's60']);
  expect(groups.at(-1)?.services.map(({ id }) => id)).toEqual(['s0']);
  expect(categoryReads).toBe(services.length);
});

it('stops a cursor cycle, keeps the first copy, and accepts those cursors again for a new filter', () => {
  const first: SalonReview = {
    id: 'first',
    rating: 5,
    text: 'First',
    createdAt: '2026-12-02T10:00:00Z',
    staffId: 'st1',
    staffName: 'Kasia',
    serviceName: 'Cut',
    reply: null,
    repliedAt: null,
  };
  const last = { ...first, id: 'last', createdAt: '2026-12-01T10:00:00Z' };
  const page = { items: [{ ...first, text: 'Duplicate' }, last, last], nextBefore: 'A' };
  expect(applyReviewPage([first], page, 'B', ['A'])).toEqual({ items: [first, last], next: null });
  expect(applyReviewPage([first], { ...page, items: [] }, undefined, ['A', 'B'])).toEqual({
    items: [],
    next: 'A',
  });
});
