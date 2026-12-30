import { expect, it, vi } from 'vitest';
import { BusinessApi, type CounterProduct } from '../src/api';
import {
  boughtBefore,
  cartLines,
  cartTotal,
  keepChoice,
  mayAdd,
  saleBody,
  saleProblem,
  STREET,
  submission,
} from '../src/counterSale';

const paste: CounterProduct = {
  id: 'paste',
  name: 'Paste',
  priceGrosze: 1999,
  available: null,
  barcode: null,
  catalogProductId: null,
};

it('distinguishes a free item from an empty cart', () => {
  const lines = cartLines({ paste: 1 }, [{ ...paste, priceGrosze: 0 }]);
  expect(cartTotal([])).toEqual({ pieces: 0, amountGrosze: 0 });
  expect(cartTotal(lines)).toEqual({ pieces: 1, amountGrosze: 0 });
  expect(saleBody(lines, STREET, 'cash', null, false).items[0]?.unitPriceGrosze).toBe(0);
});

it('totals 50 products at 99 pieces each without 32-bit truncation', () => {
  const products = Array.from({ length: 50 }, (_, i) => ({
    ...paste,
    id: 'p' + i,
    priceGrosze: 10_000_000,
  }));
  const cart = Object.fromEntries(products.map((p) => [p.id, 99]));
  expect(cartTotal(cartLines(cart, products))).toEqual({
    pieces: 4950,
    amountGrosze: 49_500_000_000,
  });
  expect(mayAdd(cart, paste)).toBe(false);
});

it('ignores an unsupported discount larger than the price and rejects negative net prices', () => {
  const product = { ...paste, discountGrosze: 2000 };
  const lines = cartLines({ paste: 1 }, [product]);
  expect(cartTotal(lines).amountGrosze).toBe(1999);
  expect(saleBody(lines, STREET, 'card', null, false).items).toEqual([
    { productId: 'paste', quantity: 1, unitPriceGrosze: 1999, available: null },
  ]);
  expect(cartLines({ paste: 1 }, [{ ...paste, priceGrosze: -1 }])).toEqual([]);
});

it.each([undefined, ' ', ''])('rejects a product with an incomplete id (%s)', (id) => {
  const product = { ...paste, id } as CounterProduct;
  expect(mayAdd({}, product)).toBe(false);
  expect(keepChoice({ [String(id)]: 1 }, [product])).toEqual({});
});

it('keeps valid cart lines when a refreshed row is null', () => {
  expect(keepChoice({ paste: 2, gone: 1 }, [null, paste] as CounterProduct[])).toEqual({
    paste: 2,
  });
});

it('replays the same sale after a disconnect and a truncated receipt', async () => {
  const fetchFn = vi
    .fn<(url: string, init?: RequestInit) => Promise<Response>>()
    .mockResolvedValueOnce(
      Response.json({
        accessToken: 'access',
        refreshToken: 'refresh',
        expiresIn: 900,
        user: {
          id: 'staff',
          email: 'staff@example.com',
          name: 'Ewa',
          locale: 'pl',
          emailVerified: true,
        },
      }),
    )
    .mockRejectedValueOnce(new TypeError('Network request failed'))
    .mockResolvedValueOnce(new Response('{"id":', { status: 201 }))
    .mockResolvedValueOnce(Response.json({ id: 'sale' }));
  const api = new BusinessApi(
    'https://api.test',
    { get: async () => null, set: async () => {} },
    fetchFn,
  );
  await api.verifyCode({ email: 'staff@example.com' }, '123456', 'pl');
  fetchFn.mockClear();
  const request = submission(
    saleBody(cartLines({ paste: 2 }, [paste]), STREET, 'card', null, false),
  );
  const send = () => api.sellOverCounter('org', 'location', request.body, request.key);
  await expect(send().catch(saleProblem)).resolves.toBe('unconfirmed');
  await expect(send().catch(saleProblem)).resolves.toBe('unconfirmed');
  await expect(send()).resolves.toMatchObject({ id: 'sale' });
  expect(fetchFn).toHaveBeenCalledTimes(3);
  for (const [, init] of fetchFn.mock.calls) {
    expect(new Headers(init?.headers).get('Idempotency-Key')).toBe(request.key);
    expect(init?.body).toBe(JSON.stringify(request.body));
  }
});

type History = Parameters<typeof boughtBefore>[0];
const history = (products: unknown) =>
  boughtBefore(
    products as History,
    'visit',
    'Europe/Warsaw',
    'en',
    new Date('2026-12-31T23:15:00Z'),
  );
const purchase = { appointmentId: null, name: 'Paste', quantity: 1, start: '2026-12-31T22:45:00Z' };

it('shows the previous year after midnight in the salon', () => {
  expect(history({ purchases: [purchase] })).toEqual([{ name: 'Paste', date: '31 December 2026' }]);
});

it('tolerates missing purchases and missing dates', () => {
  expect(history({})).toEqual([]);
  expect(history({ purchases: [null, { ...purchase, start: undefined }] })).toEqual([
    { name: 'Paste', date: '—' },
  ]);
});
