import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { OrderReturns } from '../src/screens/orderReturns';

const token = vi.hoisted(() => ({ value: 'client' as string | null }));
vi.mock('../src/storage', () => ({ tokenStore: { get: async () => token.value } }));
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
}));
const {
  cancelOrder,
  readReturns,
  returnLines,
  returnRequestId,
  sendReturn,
  sendReturnPhoto,
  stepsDone,
} = await import('../src/screens/orderReturns');

const ORDER = '0f0f0f0f-0000-4000-8000-000000000001';
const state = {
  orderId: ORDER,
  status: 'cancelled',
  items: [{ orderItemId: 'a', quantity: 2, name: 'Serum', unitPriceGrosze: 100, remaining: 2 }],
  returns: [],
} as unknown as OrderReturns;
const fetchMock = vi.fn<typeof fetch>();
const signal = new AbortController().signal;
beforeEach(() => {
  token.value = 'client';
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it('asks only as the signed-in buyer', async () => {
  fetchMock.mockImplementation(async () => Response.json(state));
  await readReturns(ORDER, signal);
  const [url, init] = fetchMock.mock.calls[0]!;
  expect(String(url)).toMatch(new RegExp('/v1/client/shop/orders/' + ORDER + '/returns$'));
  expect(init!.headers).toMatchObject({ authorization: 'Bearer client' });
  token.value = null;
  await expect(readReturns(ORDER, signal)).rejects.toMatchObject({ status: 401 });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('believes a cancellation and a request only when the server confirms them', async () => {
  fetchMock.mockImplementation(async () => Response.json({ ...state, status: 'accepted' }));
  await expect(cancelOrder(ORDER, signal)).rejects.toThrow('Unconfirmed');
  fetchMock.mockImplementation(async () => Response.json({ id: 'x', orderId: 'another' }));
  const body = { kind: 'withdrawal' as const, requestId: returnRequestId(), items: [] };
  await expect(sendReturn(ORDER, body, signal)).rejects.toThrow('Unconfirmed');
});

it('sends a photo as it is and keeps the reason of a refusal', async () => {
  const photo = new Blob(['x']);
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
  await sendReturnPhoto({ id: 'claim', orderId: ORDER }, 3, photo, 'image/png', signal);
  const [url, init] = fetchMock.mock.calls[0]!;
  expect(String(url)).toMatch(/\/returns\/claim\/photos\/3$/);
  expect(init).toMatchObject({
    method: 'PUT',
    body: photo,
    headers: { 'content-type': 'image/png' },
  });
  fetchMock.mockResolvedValueOnce(
    Response.json({ error: { code: 'PHOTO_TOO_LARGE' } }, { status: 413 }),
  );
  await expect(
    sendReturnPhoto({ id: 'claim', orderId: ORDER }, 1, photo, 'image/png', signal),
  ).rejects.toMatchObject({ status: 413, code: 'PHOTO_TOO_LARGE' });
});

it('makes a UUID also on a phone without randomUUID', () => {
  vi.stubGlobal('crypto', {});
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/;
  expect(returnRequestId()).toMatch(uuid);
  expect(returnRequestId()).not.toBe(returnRequestId());
});

it('sends every free piece unless the buyer keeps some', () => {
  const items = [
    { orderItemId: 'a', remaining: 3 },
    { orderItemId: 'b', remaining: 1 },
    { orderItemId: 'c', remaining: 0 },
  ] as OrderReturns['items'];
  expect(returnLines(items, {})).toEqual([
    { orderItemId: 'a', quantity: 3 },
    { orderItemId: 'b', quantity: 1 },
  ]);
  // Another request took a piece meanwhile: never more than what is left.
  expect(returnLines(items, { a: 5, b: 0 })).toEqual([{ orderItemId: 'a', quantity: 3 }]);
});

it('ticks the steps of both ways', () => {
  const done = (kind: 'withdrawal' | 'damaged') =>
    (['submitted', 'accepted', 'received', 'refunded'] as const).map((status) =>
      stepsDone({ kind, status }),
    );
  expect(done('withdrawal')).toEqual([1, 1, 2, 3]);
  expect(done('damaged')).toEqual([1, 2, 3, 4]);
});
