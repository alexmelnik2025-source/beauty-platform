import { expect, it, vi } from 'vitest';
import type { BusinessApi } from '../src/api';
import { newsRows, noticeDestination, readInboxPage, type Notice } from '../src/notifications';

const salon = { orgId: 'org', locationId: 'loc' };
const date = '2026-12-31';
const unknown: Notice = {
  id: 'item',
  organizationId: salon.orgId,
  appointmentId: 'visit',
  type: 'future.event' as Notice['type'],
  read: false,
  createdAt: '2026-12-31T10:00:00Z',
  data: { locationId: salon.locationId, date, time: '11:00' },
};

it('keeps unknown news without opening a visit and respects denied shop access', async () => {
  const authed = vi
    .fn()
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([null, { organizationId: salon.orgId }, unknown]);
  const api = { authed } as unknown as BusinessApi;
  const empty = await readInboxPage(api, salon);
  expect(newsRows(empty.notices, date, 'Europe/Warsaw', 'en')).toEqual([]);
  const page = await readInboxPage(api, salon);
  expect(newsRows(page.notices, date, 'Europe/Warsaw', 'en')).toEqual([
    { group: 'today' },
    { notice: unknown, arrived: '11:00', first: true, last: true },
  ]);
  expect(noticeDestination(unknown, true)).toBeNull();
  const order: Notice = { ...unknown, type: 'shop.order_new' };
  expect(noticeDestination(order, false)).toBeNull();
  expect(noticeDestination(order, true)).toEqual({ screen: 'orders' });
});

it('does not use rejected notification IDs as refresh or pagination cursors', async () => {
  const rows = Array.from({ length: 98 }, (_, i) => ({ ...unknown, id: String(i) }));
  const api = {
    authed: async () => [{ ...unknown, id: 42 }, ...rows, { ...unknown, id: '  ' }],
  } as unknown as BusinessApi;
  expect(await readInboxPage(api, salon)).toEqual({
    notices: rows,
    newestId: undefined,
    before: undefined,
  });
});
