import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ClientApi, setRequestLocale, type ShopList } from '../src/api';
import { LOCALES } from '../src/i18n';
import { searchShop } from '../src/shop';
import { formFailure } from '../src/errors';
import { pl } from '../src/locales/pl';

interface RequestCase {
  name: string;
  call: (api: ClientApi) => Promise<unknown>;
  path: string;
  method: string;
  signedIn: boolean;
  body?: unknown;
}

const requests: RequestCase[] = [
  {
    name: 'shop',
    call: (api) => api.shop({ page: 3, q: '  oil & wax  ', category: 'styling' }),
    path: '/v1/public/shop/products?page=3&pageSize=24&q=oil+%26+wax&category=styling',
    method: 'GET',
    signedIn: false,
  },
  {
    name: 'shopProduct',
    call: (api) => api.shopProduct('card/1'),
    path: '/v1/public/shop/products/card%2F1',
    method: 'GET',
    signedIn: false,
  },
  {
    name: 'reserveByToken',
    call: (api) => api.reserveByToken('manage/1', 'product/2'),
    path: '/v1/public/appointments/manage%2F1/products',
    method: 'POST',
    signedIn: false,
    body: { productId: 'product/2', quantity: 1 },
  },
  {
    name: 'reserveForNext',
    call: (api) => api.reserveForNext('visit/1', 'product/2'),
    path: '/v1/client/appointments/visit%2F1/products/next',
    method: 'POST',
    signedIn: true,
    body: { productId: 'product/2', quantity: 1 },
  },
  {
    name: 'reserveProduct',
    call: (api) => api.reserveProduct('visit/1', 'product/2'),
    path: '/v1/client/appointments/visit%2F1/products',
    method: 'POST',
    signedIn: true,
    body: { productId: 'product/2', quantity: 1 },
  },
  {
    name: 'reserveProduct from a Market card',
    call: (api) => api.reserveProduct('visit/1', 'product/2', 1, { ifAbsent: true }),
    path: '/v1/client/appointments/visit%2F1/products',
    method: 'POST',
    signedIn: true,
    body: { productId: 'product/2', quantity: 1, ifAbsent: true },
  },
  {
    name: 'unreserveProduct',
    call: (api) => api.unreserveProduct('visit/1', 'reservation/2'),
    path: '/v1/client/appointments/visit%2F1/products/reservation%2F2',
    method: 'DELETE',
    signedIn: true,
  },
  {
    name: 'usedProducts',
    call: (api) => api.usedProducts('visit/1'),
    path: '/v1/client/appointments/visit%2F1/products/used',
    method: 'GET',
    signedIn: true,
  },
  {
    name: 'visitProducts',
    call: (api) => api.visitProducts('visit/1'),
    path: '/v1/client/appointments/visit%2F1/products',
    method: 'GET',
    signedIn: true,
  },
];

describe.each(requests)('$name', (request) => {
  const origin = 'https://api.test';
  const fetchFn = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
  let api: ClientApi;

  beforeEach(async () => {
    fetchFn.mockReset();
    api = new ClientApi(origin, { get: async () => null, set: async () => {} }, fetchFn);
    fetchFn.mockResolvedValueOnce(Response.json({ person: { locale: 'uk' }, token: 'session' }));
    await api.verifyCode('anna@example.com', '123456', 'uk');
    fetchFn.mockClear();
  });

  it('sends the expected request and reads the response', async () => {
    const result = { id: 'result' };
    fetchFn.mockResolvedValueOnce(Response.json(result));
    await expect(request.call(api)).resolves.toEqual(result);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe(origin + request.path);
    expect(init?.method).toBe(request.method);
    const headers = new Headers(init?.headers);
    expect(headers.get('accept')).toBe('application/json');
    expect(headers.get('authorization')).toBe(request.signedIn ? 'Bearer session' : null);
    expect(headers.get('accept-language')).toBe('uk');
    if (request.body === undefined) {
      expect(headers.has('content-type')).toBe(false);
      expect(init?.body).toBeUndefined();
    } else {
      expect(headers.get('content-type')).toBe('application/json');
      expect(JSON.parse(String(init?.body))).toStrictEqual(request.body);
    }
  });

  it('handles the server error with its code and field path', async () => {
    const error = {
      code: 'VALIDATION_ERROR',
      message: 'Invalid value',
      details: [{ path: 'id', message: 'Invalid ID' }],
    };
    fetchFn.mockResolvedValueOnce(Response.json({ error }, { status: 400 }));
    await expect(request.call(api)).rejects.toMatchObject({
      name: 'ApiError',
      status: 400,
      ...error,
    });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('handles a dropped connection without repeating the request', async () => {
    const offline = new TypeError('Network request failed');
    fetchFn.mockRejectedValueOnce(offline);
    await expect(request.call(api)).rejects.toBe(offline);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});

it('uses the guest’s current language on every cancellable shop search', async () => {
  const fetchFn = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => Response.json({ products: [] }));
  const store = { get: async () => null, set: async () => {} };
  try {
    for (const locale of LOCALES) {
      setRequestLocale(locale);
      await searchShop('https://api.test', store, {}, new AbortController().signal);
      expect(new Headers(fetchFn.mock.lastCall?.[1]?.headers).get('accept-language')).toBe(locale);
    }
  } finally {
    fetchFn.mockRestore();
  }
});

it.each([
  [
    'broken stream',
    () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.error(new TypeError('Connection reset while reading the body'));
          },
        }),
      ),
  ],
  ['truncated JSON', () => new Response('{"products":')],
] as const)('offers a retry after HTTP 200 with %s', async (_case, brokenResponse) => {
  const page: ShopList = { products: [], total: 0, page: 1, pageSize: 24 };
  const fetchFn = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(brokenResponse())
    .mockResolvedValueOnce(Response.json(page));
  const api = new ClientApi(
    'https://api.test',
    { get: async () => null, set: async () => {} },
    fetchFn,
  );
  const retry = () => api.shop();

  const feedback = await api.shop().then(
    () => {
      throw new Error('Expected the shop read to fail');
    },
    (error: unknown) => formFailure(error, pl, retry),
  );
  expect(feedback.message).toBe(pl.error.network);
  expect(fetchFn).toHaveBeenCalledTimes(1);
  expect(feedback.retry).toBe(retry);
  await expect(feedback.retry!()).resolves.toEqual(page);
});
