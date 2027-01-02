import { afterEach, expect, it, vi } from 'vitest';
import { ClientApi, type MarketBasket } from '../src/api';
import { LOCALES } from '../src/i18n';
import { acceptedText, basketParts, totalLabel } from '../src/locales/basketParts';
import { newMergeId, SharedBasket } from '../src/screens/market/sharedBasket';
import { marketRequests } from '../src/storage';

vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));
vi.mock('expo-secure-store', () => ({}));
vi.mock('../src/config', () => ({ WEB_URL: '' }));

const saved = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (key: string) => saved.get(key) ?? null,
  setItem: (key: string, value: string) => saved.set(key, value),
  removeItem: (key: string) => saved.delete(key),
});
afterEach(() => saved.clear());

const ORDER = 'beauty.market.order';
const MERGE = 'beauty.market.merge';

function basket(quantity: number, version = 'v' + quantity, revision = quantity): MarketBasket {
  return {
    revision,
    country: 'PL',
    currency: 'PLN',
    unavailable: [],
    totalGrosze: 100 * quantity,
    calculation: quantity ? { version, expiresAt: '', confirmed: false } : null,
    parts: quantity
      ? [
          {
            salon: { slug: 'one', name: 'One', addressLine: '', postalCode: '', city: '' },
            pickup: { at: null, timezone: 'Europe/Warsaw', lapsed: false },
            items: [
              {
                marketOfferId: 'oil',
                catalogProductId: null,
                name: 'Oil',
                variantLabel: null,
                brand: null,
                photoId: null,
                seller: 'One',
                quantity,
                priceGrosze: 100,
                previousPriceGrosze: null,
                totalGrosze: 100 * quantity,
              },
            ],
            subtotalGrosze: 100 * quantity,
          },
        ]
      : [],
  };
}
const refusal = (code: string, fresh?: MarketBasket) =>
  Response.json({ error: { code, message: code }, basket: fresh }, { status: 409 });
const placed = { order: { id: 'order', parts: [] }, basket: basket(0) };

type Call = { path: string; body: unknown; key?: string };
/** Answers in order; an Error is a connection that broke. */
async function open(
  answers: (unknown | Error)[],
  {
    guest = [],
    personId = 'anna',
  }: { guest?: { marketOfferId: string; quantity: number }[]; personId?: string } = {},
) {
  const calls: Call[] = [];
  const api = new ClientApi(
    '',
    { get: async () => 'token', set: async () => {} },
    async (url, init) => {
      if (url === '/v1/client/me') return Response.json({ locale: 'pl' });
      const headers = init?.headers as Record<string, string>;
      calls.push({
        path: init?.method + ' ' + url.replace('/v1/client/market/', ''),
        body: init?.body && JSON.parse(String(init.body)),
        ...(headers['idempotency-key'] && { key: headers['idempotency-key'] }),
      });
      const answer = answers.shift();
      if (answer instanceof Error) throw answer;
      return answer instanceof Response ? answer : Response.json(answer);
    },
  );
  await api.restore();
  const onMerged = vi.fn();
  const onEnded = vi.fn();
  const shared = new SharedBasket({
    api,
    personId,
    store: marketRequests,
    guest,
    onMerged,
    onEnded,
  });
  return { shared, calls, onMerged, onEnded, state: shared.snapshot };
}
const lost = () => new TypeError('Network request failed');

it('sends quick changes one after another, each with the newest revision', async () => {
  const { shared, calls, state } = await open([basket(1), basket(2), basket(3)]);
  void shared.load();
  void shared.change('oil', (n) => n + 1);
  await shared.change('oil', (n) => n + 1);
  expect(calls.slice(1).map((c) => c.body)).toEqual([
    { quantity: 2, revision: 1 },
    { quantity: 3, revision: 2 },
  ]);
  expect(state()).toMatchObject({ busy: false, basket: { revision: 3 } });
});

it('repeats a refused change only when another device left this product alone', async () => {
  const { shared, calls, state } = await open([
    basket(1),
    refusal('BASKET_CHANGED', basket(1, 'other', 7)),
    basket(2),
    refusal('BASKET_CHANGED', basket(5)),
  ]);
  await shared.load();
  await shared.change('oil', (n) => n + 1);
  expect(calls.at(-1)!.body).toEqual({ quantity: 2, revision: 7 });
  expect(state().notice).toBeUndefined();
  await shared.change('oil', (n) => n + 1);
  expect(calls).toHaveLength(4);
  expect(state()).toMatchObject({ notice: 'BASKET_CHANGED', basket: { revision: 5 } });
});

it('merges the guest basket once, with one mergeId until the answer comes', async () => {
  const guest = [{ marketOfferId: 'oil', quantity: 2 }];
  const { shared, calls, onMerged, state } = await open(
    [lost(), { basket: basket(2), skipped: [{ marketOfferId: 'oil', reason: 'not_offered' }] }],
    { guest },
  );
  await shared.load();
  expect(onMerged).not.toHaveBeenCalled();
  expect(state()).toMatchObject({ merging: true, failure: { during: 'read' } });
  const { mergeId } = JSON.parse(saved.get(MERGE)!);
  await shared.load();
  expect(calls.map((c) => c.body)).toEqual([
    { mergeId, items: guest },
    { mergeId, items: guest },
  ]);
  expect(onMerged).toHaveBeenCalledExactlyOnceWith(['oil']);
  expect(state()).toMatchObject({ merging: false, skipped: [{ marketOfferId: 'oil' }] });
  expect(saved.has(MERGE)).toBe(false);
});

it('finishes an unanswered merge after a restart, but never for another person', async () => {
  const request = {
    personId: 'anna',
    mergeId: 'm',
    items: [{ marketOfferId: 'oil', quantity: 1 }],
  };
  saved.set(MERGE, JSON.stringify(request));
  const other = await open([basket(0)], { personId: 'jan' });
  await other.shared.load();
  expect(other.calls.map((c) => c.path)).toEqual(['GET basket']);
  const own = await open([{ basket: basket(1), skipped: [] }]);
  await own.shared.load();
  expect(own.calls[0]).toMatchObject({ path: 'POST basket/merge', body: { mergeId: 'm' } });
});

it('uses the original merge id when both the request and its guest rows survive a restart', async () => {
  const guest = [{ marketOfferId: 'oil', quantity: 2 }];
  const first = await open([lost()], { guest });
  await first.shared.load();
  const restarted = await open([{ basket: basket(2), skipped: [] }], { guest });
  await restarted.shared.load();
  expect(restarted.calls[0]?.body).toEqual(first.calls[0]?.body);
  expect(restarted.onMerged).toHaveBeenCalledExactlyOnceWith(['oil']);
});

it('keeps the products on the device when the merge is refused or there is no such server', async () => {
  const guest = [{ marketOfferId: 'oil', quantity: 1 }];
  const refused = await open([Response.json({}, { status: 422 }), basket(0)], { guest });
  await refused.shared.load();
  expect(refused.onMerged).not.toHaveBeenCalled();
  expect(refused.state()).toMatchObject({ merging: false, unsupported: false });
  const old = await open([Response.json({}, { status: 404 })], { guest });
  expect(await old.shared.change('oil', () => 1)).toBe(false);
  expect(old.state().unsupported).toBe(true);
  expect(saved.has(MERGE)).toBe(false);
});

it('orders once for a double tap and repeats a lost order with the same key', async () => {
  const { shared, calls, state } = await open([basket(1), basket(1), lost(), placed]);
  await shared.load();
  const first = shared.order('v1', 'pl');
  expect(state().ordering).toBe(true);
  await Promise.all([first, shared.order('v1', 'pl')]);
  expect(calls.map((c) => c.path)).toEqual(['GET basket', 'POST basket/confirm', 'POST orders']);
  expect(state()).toMatchObject({ ordering: false, failure: { during: 'order' } });
  const { key } = JSON.parse(saved.get(ORDER)!);
  expect(calls[2]!.key).toBe(key);
  state().failure!.retry();
  await shared.load();
  expect(calls[3]).toEqual(calls[2]);
  expect(state().order).toMatchObject({ id: 'order' });
  expect(saved.has(ORDER)).toBe(false);
});

it('finds out after a restart that the unanswered order exists', async () => {
  const attempt = { personId: 'anna', key: 'first-key', version: 'v1', locale: 'ru' };
  saved.set(ORDER, JSON.stringify(attempt));
  const { shared, calls, state } = await open([basket(0), placed]);
  await shared.load();
  expect(calls[1]).toEqual({
    path: 'POST orders',
    key: 'first-key',
    body: { version: 'v1', locale: 'ru' },
  });
  expect(state().order).toBeDefined();
});

it('never places an unanswered order by itself while its basket is unchanged', async () => {
  saved.set(ORDER, JSON.stringify({ personId: 'anna', key: 'k', version: 'v1', locale: 'pl' }));
  const { shared, calls } = await open([basket(1)]);
  await shared.load();
  expect(calls).toHaveLength(1);
});

it('asks again after a refusal and uses a new key then', async () => {
  const { shared, calls, state } = await open([
    basket(1),
    basket(1),
    refusal('BASKET_CHANGED', basket(2)),
    basket(2),
    placed,
  ]);
  await shared.load();
  await shared.order('v1', 'pl');
  expect(state()).toMatchObject({ notice: 'BASKET_CHANGED', basket: { totalGrosze: 200 } });
  expect(state().order).toBeUndefined();
  expect(saved.has(ORDER)).toBe(false);
  await shared.order('v2', 'pl');
  expect(calls[4]!.body).toEqual({ version: 'v2', locale: 'pl' });
  expect(calls[4]!.key).not.toBe(calls[2]!.key);
});

it('drops the old key when the client changes the basket after a lost order', async () => {
  const { shared, calls, state } = await open([
    basket(1),
    basket(1),
    lost(),
    basket(2),
    refusal('BASKET_CHANGED', basket(2)),
  ]);
  await shared.load();
  await shared.order('v1', 'pl');
  await shared.change('oil', (n) => n + 1);
  expect(calls[4]!.key).toBe(calls[2]!.key);
  expect(state()).toMatchObject({ notice: undefined, failure: undefined });
  expect(saved.has(ORDER)).toBe(false);
});

it('asks for another time when the salon refuses the chosen one', async () => {
  const { shared, state } = await open([basket(1), refusal('INVALID_PICKUP_TIME')]);
  await shared.load();
  await shared.pickup('one', '2027-01-12T09:15:00.000Z');
  expect(state()).toMatchObject({ badPickup: { slug: 'one', attempt: 1 }, failure: undefined });
});

it('reports the end of the session', async () => {
  const { shared, onEnded } = await open([Response.json({}, { status: 401 })]);
  await shared.load();
  expect(onEnded).toHaveBeenCalledOnce();
});

it('makes a UUID without crypto.randomUUID', () => {
  vi.stubGlobal('crypto', {});
  expect(newMergeId()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
});

it.each(LOCALES)('has every basket text in %s', (locale) => {
  for (const text of Object.values(basketParts[locale])) expect(text).toBeTruthy();
  expect(basketParts[locale].skipped).toContain('{names}');
  expect(acceptedText(locale, 3)).toContain('3');
});
it('counts salons in Russian', () => {
  expect(totalLabel('ru', 1)).toBe('Всего · 1 салон');
  expect(totalLabel('ru', 2)).toBe('Всего · 2 салона');
  expect(totalLabel('ru', 5)).toBe('Всего · 5 салонов');
});

it('does not add another unit when reopening shows that the lost change succeeded', async () => {
  const { shared, state, calls } = await open([basket(1), lost(), basket(2), basket(3)]);
  await shared.load();
  await shared.change('oil', (n) => n + 1);
  await shared.load();
  state().failure?.retry();
  await shared.load();
  expect(calls.filter((c) => c.path.startsWith('PUT'))).toHaveLength(1);
  expect(state().basket?.totalGrosze).toBe(200);
});

it('applies a failed increment just once on a double tap on retry', async () => {
  const { shared, state, calls } = await open([basket(1), lost(), basket(2), basket(3)]);
  await shared.load();
  await shared.change('oil', (n) => n + 1);
  const retry = state().failure!.retry;
  retry();
  retry();
  await shared.load();
  expect(calls).toHaveLength(3);
  expect(state().basket?.totalGrosze).toBe(200);
});

it('clears the retry after reopening finds the accepted order', async () => {
  const { shared, state } = await open([basket(1), basket(1), lost(), basket(0), placed]);
  await shared.load();
  await shared.order('v1', 'pl');
  await shared.load();
  expect(state().order).toBeDefined();
  shared.dismiss();
  expect(state().failure).toBeUndefined();
});

it('retries the order lookup without repeating an already saved increment', async () => {
  const { shared, state, calls } = await open([
    basket(1),
    basket(1),
    lost(),
    basket(2),
    lost(),
    refusal('BASKET_CHANGED', basket(2)),
  ]);
  await shared.load();
  await shared.order('v1', 'pl');
  await shared.change('oil', (n) => n + 1);
  state().failure!.retry();
  await shared.load();
  expect(calls.at(-1)).toEqual(calls[2]);
});

it('does not confirm the previous time while a new pickup is being refused', async () => {
  const current = basket(1);
  current.parts[0]!.pickup.at = '2027-01-12T09:15:00.000Z';
  const { shared, calls, state } = await open([
    current,
    refusal('INVALID_PICKUP_TIME'),
    current,
    placed,
  ]);
  await shared.load();
  const changing = shared.pickup('one', '2027-01-12T10:15:00.000Z');
  await shared.order('v1', 'pl');
  await changing;
  expect(state().badPickup?.slug).toBe('one');
  expect(calls).toHaveLength(2);
});
