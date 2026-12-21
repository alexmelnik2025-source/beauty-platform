import { expect, it } from '@jest/globals';
import type { TimeBlock, GuardedClients, SalonReviews } from '../src/api';
import { newBlockExists, sameBlock } from '../src/blocks';
import { alreadyReleased, writeErrorText } from '../src/guard';
import { confirmedReply } from '../src/reviews';
import { OfflineError } from '../src/network';
import { DICTIONARIES, LOCALES } from '../src/i18n';

const zone = 'Europe/Warsaw';
const block: TimeBlock = {
  id: 'a',
  locationId: 'l',
  staffId: null,
  date: '2027-03-22',
  time: '10:00',
  start: '2027-03-22T09:00:00Z',
  end: '2027-03-22T10:00:00Z',
  reason: null,
  seriesId: null,
  version: 1,
  deleted: false,
  updatedAt: '2027-03-22T09:00:00Z',
};
it('requires a new live id with the requested staff, instants, reason and recurrence', () => {
  const matches = (change: Partial<TimeBlock>) =>
    newBlockExists([{ ...block, ...change }], new Set(['old']), block, 1, zone);
  expect(matches({ id: 'old' })).toBe(false);
  expect(matches({ staffId: 'anna' })).toBe(false);
  expect(matches({ reason: 'meeting' })).toBe(false);
  expect(matches({ deleted: true })).toBe(false);
  expect(matches({ seriesId: 'series' })).toBe(false);
  expect(matches({ end: block.start })).toBe(false);
  expect(matches({ start: '2027-03-22T10:00:00+01:00', reason: '' })).toBe(true);
  expect(sameBlock({ ...block, version: 2 }, block)).toBe(true);
});
it('matches a skipped first week across the Warsaw clock change', () => {
  const next = {
    ...block,
    id: 'b',
    seriesId: 'weekly',
    start: '2027-03-29T08:00:00Z',
    end: '2027-03-29T09:00:00Z',
  };
  expect(newBlockExists([next], new Set(), block, 2, zone)).toBe(true);
  expect(newBlockExists([next], new Set(['b']), block, 2, zone)).toBe(false);
  expect(newBlockExists([{ ...next, seriesId: null }], new Set(), block, 2, zone)).toBe(false);
});
it('requires a new release or disappearance of this client', () => {
  const list = {
    items: [{ customerId: 'one', releasedAt: '2027-01-03T10:00:00Z' }],
  } as GuardedClients;
  expect(alreadyReleased(list, 'one', list.items[0]!.releasedAt)).toBe(false);
  expect(alreadyReleased(list, 'one', null)).toBe(true);
  expect(alreadyReleased(list, 'two', null)).toBe(true);
});
it('checks older reviews and stops on a repeated cursor', async () => {
  const read = async (before?: string) =>
    ({ items: before ? [{ id: 'one', reply: 'Thanks' }] : [], nextBefore: 'next' }) as SalonReviews;
  expect(await confirmedReply(read, 'one', 'Thanks')).toMatchObject({ id: 'one' });
  expect(await confirmedReply(read, 'one', 'Different')).toBeUndefined();
  expect(await confirmedReply(read, 'missing', 'Thanks')).toBeUndefined();
});
it.each(LOCALES)('keeps offline retry guidance separate from the banner in %s', (locale) => {
  const t = DICTIONARIES[locale];
  const hint = writeErrorText(new OfflineError(), t);
  expect(hint.length).toBeGreaterThan(0);
  expect(t.error.network).toContain(hint);
  expect(hint).not.toContain(t.offline.title);
});
