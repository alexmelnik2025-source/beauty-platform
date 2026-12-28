import { expect, it } from 'vitest';
import type { Location } from '../src/api';
import { messagesChanges, messagesForm } from '../src/messages';
import { newsRows, noticesOfSalon, type Notice } from '../src/notifications';

const notice: Notice = {
  id: 'b',
  organizationId: 'org',
  type: 'appointment.booked',
  appointmentId: null,
  read: false,
  createdAt: '2026-12-27T23:00:00Z',
  data: { locationId: 'salon', date: '2026-12-28', time: '10:00' },
};

it('keeps the first position and any confirmed read on a repeated ID within a page', () => {
  const other = { ...notice, id: 'a' };
  const read = { ...notice, read: true };
  const elsewhere = { ...other, organizationId: 'other', read: true };
  expect(noticesOfSalon([notice, other, elsewhere, read, notice], 'org', 'salon')).toEqual([
    read,
    other,
  ]);
  expect(notice.read).toBe(false);
});

it('skips rows without a usable ID for marking as read', () => {
  expect(noticesOfSalon([{ ...notice, id: ' ' }, notice], 'org', 'salon')).toEqual([notice]);
});

it('shows no arrival date for a null timestamp', () => {
  const missing = { ...notice, createdAt: null } as unknown as Notice;
  expect(newsRows([missing], '2026-12-28', 'Europe/Warsaw', 'ru')).toMatchObject([
    { group: 'earlier' },
    { arrived: '' },
  ]);
});

it('does not resubmit a saved invitation when editing another setting', () => {
  const saved = { winbackEnabled: true, winbackText: ' Hello ' } as Location;
  expect(messagesChanges(saved, { ...messagesForm(saved), waitlistHoldMinutes: 10 })).toEqual({
    changes: { waitlistHoldMinutes: 10 },
  });
});

it('treats a blank rebooking template and whitespace as the same default', () => {
  const saved = { rebookReminderDays: 30, rebookReminderText: '' } as Location;
  expect(messagesChanges(saved, { ...messagesForm(saved), rebookText: '  ' })).toEqual({
    changes: {},
  });
});
