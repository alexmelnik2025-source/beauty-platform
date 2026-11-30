import { expect, it } from 'vitest';
import type { Location } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { messagesChanges, messagesForm } from '../src/messages';
import { opensVisit, type Notice } from '../src/notifications';
import { reviewLine, type Review } from '../src/reviews';

it.each([' Zapraszamy! ', 'Ł'.repeat(501)])('preserves an untouched legacy reminder', (text) => {
  const saved = { rebookReminderText: text, waitlistHoldMinutes: 10 } as Location;
  expect(messagesChanges(saved, { ...messagesForm(saved), waitlistHoldMinutes: 15 })).toEqual({
    changes: { waitlistHoldMinutes: 15 },
  });
});

it.each([undefined, '', '  '])(
  'keeps a notice without a visit ID out of visit navigation',
  (id) => {
    expect(opensVisit({ type: 'appointment.booked', appointmentId: id } as Notice)).toBe(false);
  },
);

it('keeps review details when the salon time zone cannot be used', () => {
  const review = {
    customerName: 'Anna',
    serviceName: 'Broda',
    staffName: 'Łucja',
    visitStartAt: '2026-11-30T23:30:00Z',
  } as Review;
  expect(reviewLine(review, DICTIONARIES.pl, 'pl', 'Europe/Warszawa')).toBe('Anna · Broda u Łucja');
});
