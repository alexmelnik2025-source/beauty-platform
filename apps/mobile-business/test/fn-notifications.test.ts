import { expect, it } from 'vitest';
import { preserveReadReceipts, type Notice } from '../src/notifications';

const notice: Notice = {
  id: 'existing',
  organizationId: 'org',
  type: 'appointment.booked',
  appointmentId: 'visit',
  read: false,
  createdAt: '2026-03-28T15:00:00Z',
  data: {
    locationId: 'salon',
    start: '2026-03-28T23:15:00Z',
    date: '2026-03-29',
    time: '00:15',
    serviceName: 'Strzyżenie',
    staffName: 'Anna',
    customerName: null,
    by: 'client',
  },
};

it('retains a confirmed read on a stale refresh and displays the new server page in order', () => {
  const incoming = [
    { ...notice, id: 'new' },
    { ...notice, type: 'appointment.rescheduled' as const },
  ];
  const shown = [
    { ...notice, read: true },
    { ...notice, id: 'old', read: true },
  ];
  expect(preserveReadReceipts(incoming, shown)).toEqual([
    incoming[0],
    { ...incoming[1], read: true },
  ]);
  expect(incoming[1]?.read).toBe(false);
});

it('accepts reads from another device and removes rows that left the page', () => {
  const updated = { ...notice, read: true };
  expect(preserveReadReceipts([updated], [notice])).toEqual([updated]);
  expect(preserveReadReceipts([], [updated])).toEqual([]);
});
