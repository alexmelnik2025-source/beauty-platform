import { expect, it } from 'vitest';
import type { Calendar, NewAppointment } from '../src/api';
import { findSubmittedVisit } from '../src/newVisit';

const request: NewAppointment = {
  serviceId: 'cut',
  staffId: 'anna',
  start: '2026-12-01T10:00:00+01:00',
  customer: { name: 'Jan Nowak', phone: '+48600123456' },
  alreadyHappened: true,
  paid: true,
  paymentMethod: 'card',
  note: 'Short',
};
const visit = {
  source: 'manual',
  status: 'completed',
  staff: { id: 'anna' },
  service: { id: 'cut' },
  start: '2026-12-01T09:00:00.000Z',
  customer: { id: 'jan', name: 'Jan Nowak', phone: '+48600123456', email: null },
  paidAt: '2026-12-01T11:00:00Z',
  paymentMethod: 'card',
  note: 'Short',
} as Calendar['appointments'][number];

it('recovers the completed walk-in with the same contacts, payment and instant', () => {
  expect(findSubmittedVisit([visit], request)).toBe(visit);
});

it.each([
  { source: 'online' },
  { status: 'cancelled' },
  { staff: { id: 'other' } },
  { service: { id: 'other' } },
  { start: '2026-12-01T10:00:00Z' },
  { note: null },
  { paidAt: null },
  { paymentMethod: 'cash' },
  { customer: { ...visit.customer!, name: 'Someone else' } },
  { customer: { ...visit.customer!, phone: null } },
] as Partial<typeof visit>[])('does not claim a different appointment: %j', (change) => {
  expect(findSubmittedVisit([{ ...visit, ...change }], request)).toBeUndefined();
});

it('matches a chosen card by ID even if the caller cannot see contacts', () => {
  const item = { ...visit, customer: { ...visit.customer!, phone: null } };
  const { customer: _customer, ...body } = request;
  expect(findSubmittedVisit([item], { ...body, customerId: 'jan' })).toBe(item);
  expect(findSubmittedVisit([item], { ...body, customerId: 'different' })).toBeUndefined();
});
