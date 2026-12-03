import { expect, it } from 'vitest';
import type { Location, SalonReviews } from '../src/api';
import { messagesChanges, messagesForm } from '../src/messages';
import { withReviewReply, type Review } from '../src/reviews';

const review: Review = {
  id: 'review',
  rating: 4,
  text: 'Great service',
  customerId: null,
  customerName: null,
  staffId: 'stylist',
  staffName: 'Anna',
  serviceName: 'Haircut',
  appointmentId: 'visit',
  visitStartAt: '2026-12-01T10:00:00Z',
  createdAt: '2026-12-01T12:00:00Z',
  updatedAt: '2026-12-01T12:00:00Z',
  reply: null,
  repliedAt: null,
};
const page: SalonReviews = {
  enabled: true,
  count: 2,
  average: 4,
  stars: [0, 0, 0, 2, 0],
  unanswered: 2,
  staff: [],
  services: [],
  items: [review],
  nextBefore: review.id,
};
const answered = { ...review, reply: 'Thank you!' };

it('keeps the cursor when the last loaded unanswered review is answered', () => {
  expect(withReviewReply(page, answered, true)).toEqual({ ...page, items: [], unanswered: 1 });
});

it('counts a reply once and restores the unanswered count when it is removed', () => {
  const updated = withReviewReply(page, answered, false)!;
  expect(updated).toEqual({ ...page, items: [answered], unanswered: 1 });
  expect(withReviewReply(updated, answered, false)).toEqual(updated);
  expect(withReviewReply(updated, review, false)).toEqual(page);
});

it('an overlong hidden draft lets the salon turn reminders off and keeps the saved template', () => {
  const saved = { rebookReminderDays: 30, rebookReminderText: 'Come back soon!' } as Location;
  const draft = { ...messagesForm(saved), rebookText: 'A'.repeat(501) };
  expect(messagesChanges(saved, draft)).toEqual({ problem: 'rebookText' });
  expect(messagesChanges(saved, { ...draft, rebookOn: false })).toEqual({
    changes: { rebookReminderDays: 0 },
  });
});
