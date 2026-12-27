import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { pl } from '../src/locales/pl';
import {
  applyReviewPage,
  changedReviewFilter,
  reviewFieldError,
  type SalonReview,
} from '../src/salonReviews';
import { ReviewRow } from '../src/screens/SalonReviews';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/storage', () => ({ tokenStore: {} }));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const first: SalonReview = {
  id: 'one',
  createdAt: '2026-12-01T10:00:00Z',
  staffId: 'ewa',
  staffName: 'Ewa',
  rating: 5,
  serviceName: 'Haircut',
  text: null,
  reply: null,
  repliedAt: null,
};
const older = { ...first, id: 'two', createdAt: '2026-11-29T10:00:00Z' };

it('appends overlapping pages and stops if the server repeats its cursor', () => {
  const page = applyReviewPage([], { items: [first], nextBefore: 'one' });
  expect(page.next).toBe('one');
  expect(applyReviewPage(page.items, { items: [first, older], nextBefore: 'one' }, 'one')).toEqual({
    items: [first, older],
    next: null,
  });
  expect(applyReviewPage([first, older], { items: [], nextBefore: null })).toEqual({
    items: [],
    next: null,
  });
});

it('does not request a first page for either selected chip, and resets stars only for a new specialist', () => {
  const current = { staffId: 'ewa', rating: 5 };
  expect(changedReviewFilter(current, { staffId: 'ewa' })).toBeNull();
  expect(changedReviewFilter(current, { rating: 5 })).toBeNull();
  expect(changedReviewFilter(current, { staffId: null })).toEqual({ staffId: null, rating: null });
  expect(changedReviewFilter(current, { rating: null })).toEqual({ staffId: 'ewa', rating: null });
  expect(changedReviewFilter({ staffId: null, rating: null }, { rating: 4 })).toEqual({
    staffId: null,
    rating: 4,
  });
});

it('accepts a rating alone and counts review text after trimming, as the API does', () => {
  expect(reviewFieldError(0, '')).toBe('rating');
  expect(reviewFieldError(1, '')).toBeUndefined();
  expect(reviewFieldError(5, ' '.repeat(1001))).toBeUndefined();
  expect(reviewFieldError(5, ' ' + 'x'.repeat(1000) + '\n')).toBeUndefined();
  expect(reviewFieldError(5, 'x'.repeat(1001))).toBe('text');
});

it('renders a salon reply to a rating-only review and preserves the full text of a long review', () => {
  const render = (review: SalonReview) =>
    renderToStaticMarkup(createElement(ReviewRow, { review, t: pl, locale: 'pl', divided: false }));
  const withReply = render({ ...first, reply: 'Dziękujemy!' });
  expect(withReply).toContain('★★★★★');
  expect(withReply).toContain(pl.salonReviews.salonReply + ': Dziękujemy!');
  const longText = 'Bardzo miła obsługa. '.repeat(48).slice(0, 1000);
  const withoutReply = render({ ...first, text: longText });
  expect(withoutReply).toContain(longText);
  expect(withoutReply).not.toContain(pl.salonReviews.salonReply);
});

it('labels a review written just before local midnight as yesterday', () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date(2026, 11, 2, 0, 5));
    const review = { ...first, createdAt: new Date(2026, 11, 1, 23, 55).toISOString() };
    const html = renderToStaticMarkup(
      createElement(ReviewRow, { review, t: pl, locale: 'pl', divided: false }),
    );
    expect(html).toContain('wczoraj');
  } finally {
    vi.useRealTimers();
  }
});
