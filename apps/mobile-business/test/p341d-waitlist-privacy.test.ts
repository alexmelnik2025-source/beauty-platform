import { expect, it, vi } from 'vitest';
import { ApiError, type CustomerExport, type SalonWaitlist } from '../src/api';
import { eraseErrorText, shareExport } from '../src/clientPrivacy';
import { DICTIONARIES } from '../src/i18n';
import { waitlistOfDay, type WaitlistEntry } from '../src/waitlist';

const date = '2026-12-31';
const waiting = {
  id: 'one',
  date,
  status: 'waiting',
  createdAt: '2026-12-30T12:00:00Z',
} as WaitlistEntry;

it.each([null, {}, { items: null }, { items: {} }, { items: [] }])(
  'handles an empty waitlist %j',
  (list) => {
    expect(waitlistOfDay(list as SalonWaitlist, date)).toEqual([]);
  },
);

it('skips rows without an actionable id', () => {
  const items = [{ ...waiting, id: ' ' }, waiting];
  expect(waitlistOfDay({ from: date, items }, date)).toEqual([waiting]);
});

it('does not reopen a cancelled request or lose a separate request', () => {
  const cancelled = { ...waiting, status: 'cancelled' } as const;
  const other = { ...waiting, id: 'two' };
  for (const items of [
    [waiting, cancelled, other],
    [cancelled, other, waiting],
  ]) {
    expect(waitlistOfDay({ from: date, items }, date)).toEqual([other]);
  }
});

it('keeps the notification when the waiting row is repeated', () => {
  const notified = { ...waiting, status: 'notified', notifiedAt: '2026-12-30T13:00:00Z' } as const;
  for (const items of [
    [waiting, notified],
    [notified, waiting],
  ]) {
    expect(waitlistOfDay({ from: date, items }, date)).toEqual([notified]);
  }
});

it.each([401, 403, 404])('hides client details on HTTP %i', (status) => {
  const denied = new ApiError(status, 'private', 'CUSTOMER_HAS_UPCOMING_VISITS', [
    { path: 'upcoming', message: '17' },
  ]);
  for (const t of Object.values(DICTIONARIES)) {
    expect(eraseErrorText(denied, t)).toBe(status === 403 ? t.clientPrivacy.ownerOnly : null);
  }
});

it('handles incomplete visit details on a conflict', () => {
  const error = new ApiError(409, 'private', 'CUSTOMER_HAS_UPCOMING_VISITS', [
    { path: 'upcoming', message: null as unknown as string },
  ]);
  expect(eraseErrorText(error, DICTIONARIES.en)).toBe(DICTIONARIES.en.clientPrivacy.upcoming);
});

it.each([{}, { client: { id: 'other', name: 'Private' } }])(
  'never shares an unverified export %j',
  async (data) => {
    const download = vi.fn();
    const native = vi.fn();
    await expect(shareExport('one', data as CustomerExport, { download })).resolves.toBe('failed');
    await expect(shareExport('one', data as CustomerExport, { native })).resolves.toBe('failed');
    expect(download).not.toHaveBeenCalled();
    expect(native).not.toHaveBeenCalled();
  },
);
