import { expect, it } from 'vitest';
import { BusinessApi } from '../src/api';
import { appendInboxPage, readInboxPage, type Notice } from '../src/notifications';

const salon = { orgId: 'org', locationId: 'salon' };
function notice(id: string, locationId = salon.locationId): Notice {
  return {
    id,
    organizationId: salon.orgId,
    type: 'appointment.cancelled',
    appointmentId: null,
    read: false,
    createdAt: '2026-12-03T08:00:00Z',
    data: {
      locationId,
      start: '2026-12-03T08:00:00Z',
      date: '2026-12-03',
      time: '09:00',
      serviceName: 'Broda',
      staffName: 'Jan',
      customerName: null,
      by: 'salon',
    },
  };
}

function apiWithPages(pages: Notice[][]) {
  const urls: URL[] = [];
  const api = new BusinessApi(
    'https://api.test',
    { get: async () => 'refresh', set: async () => {} },
    async (url, init) => {
      if (url.endsWith('/auth/refresh')) return Response.json({ accessToken: 'access' });
      expect(init?.headers).toHaveProperty('authorization', 'Bearer access');
      urls.push(new URL(url));
      return Response.json(pages.shift());
    },
  );
  return { api, urls };
}

it('uses the unfiltered cursor even when the entire page is from another salon', async () => {
  const elsewhere = Array.from({ length: 100 }, (_, i) => notice(String(i), 'elsewhere'));
  const { api, urls } = apiWithPages([elsewhere, [notice('older')]]);
  const first = await readInboxPage(api, salon);
  expect(first).toEqual({ notices: [], newestId: '0', before: '99' });
  const older = await readInboxPage(api, salon, first.before);
  expect(appendInboxPage(first, older)).toEqual({
    notices: [notice('older')],
    newestId: '0',
    before: undefined,
  });
  expect(urls.map((url) => url.pathname + url.search)).toEqual([
    '/v1/me/notifications?limit=100',
    '/v1/me/notifications?limit=100&before=99',
  ]);
});

it('stops at an empty or repeated page and keeps confirmed reads on overlap', async () => {
  const full = Array.from({ length: 100 }, (_, i) => notice(String(i)));
  const { api } = apiWithPages([[], full, full]);
  expect(await readInboxPage(api, salon)).toEqual({
    notices: [],
    before: undefined,
    newestId: undefined,
  });
  const first = await readInboxPage(api, salon);
  const read = { ...full[0]!, read: true };
  const current = { ...first, notices: [read, ...full.slice(1)] };
  const repeated = await readInboxPage(api, salon, first.before);
  const result = appendInboxPage(current, repeated);
  expect(result.before).toBeUndefined();
  expect(result.notices).toEqual(current.notices);
});
