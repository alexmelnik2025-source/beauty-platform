import { expect, it } from '@jest/globals';
import { waitlistEntryStatus } from '../src/waitlist';
import { DICTIONARIES, LOCALES, fill } from '../src/i18n';
import { waitlistWords } from '../src/waitlistWords';

it.each(LOCALES)('provides a window, booked status and both offer times in %s', (locale) => {
  const words = waitlistWords(DICTIONARIES[locale]);
  expect(words.allDay).toBeTruthy();
  expect(words.booked).toBeTruthy();
  expect(fill(words.offered, { time: '12:30', until: '09:45' })).toMatch(/12:30.*09:45/);
});

it('uses salon time for the deadline, including when the Warsaw clock changes', () => {
  const t = DICTIONARIES.pl;
  const entry = {
    createdAt: '2026-10-24T20:00:00Z',
    notifiedAt: null,
    status: 'offered' as const,
    offerTime: '15:30',
    offerExpiresAt: '2026-10-25T01:45:00Z',
  };
  const status = (row: Parameters<typeof waitlistEntryStatus>[0]) =>
    waitlistEntryStatus(row, 'Europe/Warsaw', t.waitlist, waitlistWords(t), t.clients.status.held);
  expect(status(entry)).toBe('Termin 15:30 trzymany do 02:45');
  expect(status({ ...entry, offerTime: null })).toBe(t.clients.status.held);
  expect(status({ ...entry, status: 'booked' })).toBe('Zarezerwowano z listy');
});
