import { expect, it } from 'vitest';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import {
  waitlistEntryStatus,
  waitlistOfDay,
  waitlistStatus,
  type WaitlistEntry,
} from '../src/waitlist';
import { waitlistWords } from '../src/waitlistWords';

const date = '2026-12-28';
const zone = 'Europe/Warsaw';
const t = DICTIONARIES.en;
const entry = {
  status: 'notified' as const,
  createdAt: '2026-12-27T23:00:00Z',
  notifiedAt: '2026-12-27T23:05:00Z',
};

it('ignores null rows even when no clients remain', () => {
  const emptyRow = null as unknown as WaitlistEntry;
  const client = { ...entry, date, id: 'a' } as WaitlistEntry;
  expect(waitlistOfDay({ from: date, items: [emptyRow] }, date)).toEqual([]);
  expect(waitlistOfDay({ from: date, items: [emptyRow, client] }, date)).toEqual([client]);
});

it('keeps clients with unknown join times after the chronological queue', () => {
  const items = ['2026-12-28T02:00:00Z', '', entry.createdAt].map(
    (createdAt, i) => ({ ...entry, date, id: String(i), createdAt }) as WaitlistEntry,
  );
  expect(waitlistOfDay({ from: date, items }, date)).toEqual([items[2], items[0], items[1]]);
});

it.each([
  [{ createdAt: '' }, 'Told 00:05 · Joined —'],
  [{ notifiedAt: 'invalid' }, 'Told — · Joined 00:00'],
] as const)('keeps the other salon time for %j', (fields, expected) => {
  expect(waitlistStatus({ ...entry, ...fields }, zone, t.waitlist)).toBe(expected);
});

it('uses the held label for an unreadable offer deadline', () => {
  expect(
    waitlistEntryStatus(
      { ...entry, status: 'offered', offerTime: '15:30', offerExpiresAt: 'invalid' },
      zone,
      t.waitlist,
      waitlistWords(t),
      t.clients.status.held,
    ),
  ).toBe(t.clients.status.held);
});

it.each(LOCALES)('keeps %s waitlist phrases when copying the screen dictionary', (locale) => {
  const dictionary = DICTIONARIES[locale];
  expect(waitlistWords({ ...dictionary })).toEqual(waitlistWords(dictionary));
});
