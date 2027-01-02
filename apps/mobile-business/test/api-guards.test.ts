import { expect, it } from 'vitest';
import { BusinessApi } from '../src/api';

const org = '/v1/organizations/o';
const salon = org + '/locations/l';
const movement = { date: '2026-12-26', kind: 'out' as const, amountGrosze: 500, note: 'cash' };
const voucher = { amountGrosze: 20000, validUntil: null, recipient: null, note: null };
const block = { staffId: null, start: '2026-12-26T10:00:00Z', end: '2026-12-26T11:00:00Z' };
const service = {
  name: 'Cut',
  description: null,
  durationMinutes: 30,
  bufferMinutes: 0,
  priceGrosze: 5000,
  active: true,
  categoryId: null,
  color: null,
  wishPhotos: false,
  staffIds: [],
};
const staff = { displayName: 'Jan', sortOrder: 1, serviceIds: [] };
const customer = { name: 'Jan', phone: '+48600100200', locale: 'pl' as const };
const items = [{ productId: 'p', quantity: 2 }];
const key = 'operation-12345678';

async function request(run: (api: BusinessApi) => Promise<unknown>) {
  const calls: {
    path: string;
    method?: string;
    body: unknown;
    key: string | null;
    signal?: AbortSignal | null;
  }[] = [];
  const api = new BusinessApi(
    '',
    { get: async () => 'refresh', set: async () => {} },
    async (path, init = {}) => {
      const headers = new Headers(init.headers);
      if (path === '/v1/auth/refresh') {
        expect(headers.has('Idempotency-Key')).toBe(false);
        return Response.json({ accessToken: 'token' });
      }
      expect(headers.get('authorization')).toBe('Bearer token');
      calls.push({
        path,
        method: init.method,
        body: init.body ? JSON.parse(String(init.body)) : undefined,
        key: headers.get('Idempotency-Key'),
        signal: init.signal,
      });
      return Response.json({});
    },
  );
  await run(api);
  expect(calls).toHaveLength(1);
  return calls[0]!;
}

it('always sends the same retry key for the same till movement', async () => {
  const send = (api: BusinessApi) => api.addTillMovement('o', 'l', movement, key);
  const original = await request(send);
  expect(original).toMatchObject({
    method: 'POST',
    path: salon + '/reports/till-movements',
    body: movement,
    key,
  });
  expect(await request(send)).toEqual(original);
});

const posts: [string, unknown, (api: BusinessApi, ...args: [string?]) => Promise<unknown>][] = [
  [salon + '/gift-vouchers', voucher, (a, ...k) => a.sellGiftVoucher('o', 'l', voucher, ...k)],
  [
    salon + '/gift-vouchers/v/redeem',
    { amountGrosze: 500, note: 'paid', appointmentId: 'visit' },
    (a, ...k) => a.redeemGiftVoucher('o', 'l', 'v', 500, ' paid ', 'visit', ...k),
  ],
  [
    org + '/loyalty/accounts/c/adjustments',
    { points: -5, reason: 'fix' },
    (a, ...k) => a.adjustLoyaltyBalance('o', 'c', -5, 'fix', ...k),
  ],
  [
    org + '/loyalty/accounts/c/redemptions',
    { rewardId: 'r' },
    (a, ...k) => a.redeemLoyaltyReward('o', 'c', 'r', ...k),
  ],
  [salon + '/time-blocks', block, (a, ...k) => a.addTimeBlock('o', 'l', block, ...k)],
  [
    salon + '/time-blocks/series',
    { ...block, weeks: 8 },
    (a, ...k) => a.addTimeBlockSeries('o', 'l', { ...block, weeks: 8 }, ...k),
  ],
  [salon + '/services', service, (a, ...k) => a.createService('o', 'l', service, ...k)],
  [
    salon + '/service-categories',
    { name: 'Hair' },
    (a, ...k) => a.createServiceCategory('o', 'l', 'Hair', ...k),
  ],
  [salon + '/staff', staff, (a, ...k) => a.createStaff('o', 'l', staff, ...k)],
  [org + '/customers', customer, (a, ...k) => a.createCustomer('o', customer, ...k)],
  [
    salon + '/products/p/restock',
    { quantity: 2 },
    (a, ...k) => a.restockProduct('o', 'l', 'p', 2, ...k),
  ],
  [
    salon + '/products/p/write-off',
    { quantity: 3, note: 'Damaged' },
    (a, ...k) => a.writeOffProduct('o', 'l', 'p', 3, 'Damaged', ...k),
  ],
  [salon + '/products/delivery', { items }, (a, ...k) => a.delivery('o', 'l', items, ...k)],
  [
    salon + '/products/stocktake',
    { counts: items },
    (a, ...k) => a.stocktake('o', 'l', items, ...k),
  ],
];
it.each(posts)('preserves POST %s and forwards an optional retry key', async (path, body, send) => {
  const original = await request((a) => send(a));
  expect(original).toMatchObject({ method: 'POST', path, body, key: null });
  expect(await request((a) => send(a, key))).toEqual({ ...original, key });
});

const path = salon + '/reviews/r/reply';
const expectedUpdatedAt = '2026-12-26T08:00:00Z';
const expectedRepliedAt = '2026-12-26T09:00:00Z';
it('guards the first reply and edits without changing old replies', async () => {
  expect(await request((a) => a.replyToReview('o', 'l', 'r', 'ok'))).toEqual({
    method: 'PUT',
    path,
    body: { text: 'ok' },
    key: null,
  });
  for (const version of [
    { expectedRepliedAt: null, expectedUpdatedAt },
    { expectedRepliedAt, expectedUpdatedAt },
  ]) {
    expect((await request((a) => a.replyToReview('o', 'l', 'r', 'ok', version))).body).toEqual({
      text: 'ok',
      ...version,
    });
  }
});
it('sends reply deletion versions in the query only when supplied', async () => {
  const original = await request((a) => a.removeReviewReply('o', 'l', 'r'));
  expect(original).toEqual({ method: 'DELETE', path, body: undefined, key: null });
  const version = { expectedRepliedAt, expectedUpdatedAt };
  expect(await request((a) => a.removeReviewReply('o', 'l', 'r', version))).toEqual({
    ...original,
    path: path + '?' + new URLSearchParams(version),
  });
});
it('distinguishes no happy hours guard from an empty set of rules', async () => {
  const original = await request((a) => a.saveHappyHours('o', 'l', []));
  expect(original).toEqual({
    method: 'PUT',
    path: salon + '/happy-hours',
    body: { rules: [] },
    key: null,
  });
  for (const expectedRuleIds of [[], ['one', 'two']]) {
    expect(await request((a) => a.saveHappyHours('o', 'l', [], expectedRuleIds))).toEqual({
      ...original,
      body: { rules: [], expectedRuleIds },
    });
  }
});
const filter = { organizationId: 'org&2', locationId: 'a/b' };
const query = 'organizationId=org%262&locationId=a%2Fb';
it('filters the notification list while preserving limit and cancellation', async () => {
  const { signal } = new AbortController();
  const original = await request((a) => a.notifications(12, signal));
  expect(original).toEqual({
    method: 'GET',
    path: '/v1/me/notifications?limit=12',
    signal,
    key: null,
  });
  expect(await request((a) => a.notifications(12, signal, filter))).toEqual({
    ...original,
    path: original.path + '&' + query,
  });
});
it('filters the unread count only when requested', async () => {
  const original = await request((a) => a.unreadNotifications());
  expect(original).toEqual({ method: 'GET', path: '/v1/me/notifications/unread-count', key: null });
  expect(await request((a) => a.unreadNotifications(filter))).toEqual({
    ...original,
    path: original.path + '?' + query,
  });
});
