import { expect, it } from 'vitest';
import { appendInboxPage, type Notice } from '../src/notifications';

it('accepts a read receipt from an overlapping older page without repeating the notice', () => {
  const item: Notice = {
    id: 'notice',
    organizationId: 'org',
    type: 'appointment.cancelled',
    appointmentId: null,
    read: false,
    createdAt: '2026-12-03T08:00:00Z',
    data: {
      locationId: 'loc',
      start: '2026-12-03T08:00:00Z',
      date: '2026-12-03',
      time: '09:00',
      serviceName: 'Broda',
      staffName: 'Jan',
      customerName: null,
      by: 'salon',
    },
  };
  const read = { ...item, read: true };
  const current = { notices: [item], newestId: item.id, before: item.id };
  expect(appendInboxPage(current, { notices: [read] }).notices).toEqual([read]);
  expect(current.notices[0]?.read).toBe(false);
});
