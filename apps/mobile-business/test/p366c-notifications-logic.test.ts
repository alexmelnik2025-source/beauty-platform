import { expect, it, vi } from 'vitest';
import type { BusinessApi } from '../src/api';
import {
  appendInboxPage,
  newsRows,
  noticeDestination,
  noticeKind,
  readInboxPage,
  type Notice,
} from '../src/notifications';

const salon = { orgId: 'org', locationId: 'loc' };
const today = '2027-01-01';
const notice: Notice = {
  id: 'newest',
  organizationId: salon.orgId,
  type: 'appointment.booked',
  appointmentId: 'visit',
  read: false,
  createdAt: '2026-12-31T23:00:00Z',
  data: { locationId: salon.locationId, date: today, time: '14:00' },
};

function inbox(...responses: unknown[]) {
  const authed = vi.fn<(method: string, path: string) => Promise<unknown>>();
  for (const response of responses) {
    if (response instanceof Error) authed.mockRejectedValueOnce(response);
    else authed.mockResolvedValueOnce(response);
  }
  return { api: { authed } as unknown as BusinessApi, authed };
}

it('leaves both cursors unset on an empty first page of unread notices', async () => {
  const { api } = inbox([]);
  const page = await readInboxPage(api, salon, undefined, undefined, { unreadOnly: true });
  expect(page).toStrictEqual({ notices: [], newestId: undefined, before: undefined });
  expect(newsRows(page.notices, today, 'Europe/Warsaw', 'en')).toEqual([]);
});

it('does not infer a visit kind or a destination from an unfamiliar appointment subtype', () => {
  const future = { ...notice, type: 'appointment.booked_extra' as Notice['type'] };
  expect(noticeKind(future)).toBeNull();
  expect(noticeDestination(future, true)).toBeNull();
  expect(noticeKind(notice)).toBe('booked');
  expect(noticeDestination(notice, true)).toEqual({ screen: 'visit', id: 'visit' });
});

it('skips an unscoped copy without losing a later copy missing arrival and visit details', async () => {
  const partial = {
    id: 'partial',
    organizationId: salon.orgId,
    type: notice.type,
    data: { locationId: salon.locationId },
    read: false,
  };
  const { api } = inbox([notice, { ...partial, data: null, read: true }, partial]);
  const page = await readInboxPage(api, salon);
  expect(page.notices).toEqual([notice, partial]);
  expect(noticeDestination(page.notices[1]!, false)).toBeNull();
  expect(newsRows(page.notices, today, 'Europe/Warsaw', 'en').slice(-2)).toEqual([
    { group: 'earlier' },
    { notice: partial, arrived: '', first: true, last: true },
  ]);
});

it('keeps server order for tied arrivals across pages at Warsaw New Year', () => {
  const tied = { ...notice, id: 'a', createdAt: '2027-01-01T00:00:00+01:00' };
  const previous = { ...notice, id: 'previous', createdAt: '2026-12-31T22:59:59Z' };
  const page = appendInboxPage({ notices: [notice] }, { notices: [tied, previous] });
  expect(newsRows(page.notices, today, 'Europe/Warsaw', 'en')).toEqual([
    { group: 'today' },
    { notice, arrived: '00:00', first: true, last: false },
    { notice: tied, arrived: '00:00', first: false, last: true },
    { group: 'yesterday' },
    { notice: previous, arrived: '23:59', first: true, last: true },
  ]);
});

it('retries the same unread salon query after failure without splitting the cursor', async () => {
  const failure = new Error('offline');
  const { api, authed } = inbox(failure, [notice]);
  const before = 'page+2&next=3';
  const load = () =>
    readInboxPage(api, salon, before, undefined, {
      unreadOnly: true,
      filter: { locationId: salon.locationId },
    });
  await expect(load()).rejects.toBe(failure);
  await expect(load()).resolves.toEqual({
    notices: [notice],
    newestId: notice.id,
    before: undefined,
  });
  expect(authed).toHaveBeenCalledTimes(2);
  for (const [method, path] of authed.mock.calls) {
    const url = new URL(path, 'https://api.test');
    expect(method).toBe('GET');
    expect(url.pathname).toBe('/v1/me/notifications');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      limit: '100',
      locationId: salon.locationId,
      unreadOnly: 'true',
      before,
    });
  }
});
