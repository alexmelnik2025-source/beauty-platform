import { afterEach, expect, it, vi } from 'vitest';
import { orderPickup } from '../src/screens/pickupOrder';

vi.mock('../src/config', () => ({ API_URL: '' }));
vi.mock('../src/storage', () => ({ tokenStore: { get: async () => 'client' } }));

const pickupAt = '2027-01-03T11:00:00Z';
const items = [
  { productId: 'oil', quantity: 1 },
  { productId: 'gel', quantity: 2 },
];
const body = { pickupAt, items };
afterEach(() => {
  vi.unstubAllGlobals();
});

it('propagates a sold-out pickup conflict without retrying a reduced basket', async () => {
  const post = vi
    .fn()
    .mockResolvedValue(Response.json({ error: { code: 'OUT_OF_STOCK' } }, { status: 409 }));
  vi.stubGlobal('fetch', post);
  await expect(orderPickup('studio', body, 'basket')).rejects.toMatchObject({
    status: 409,
    code: 'OUT_OF_STOCK',
  });
  expect(post).toHaveBeenCalledTimes(1);
  expect(JSON.parse(post.mock.calls[0]![1].body)).toEqual(body);
});

it.each([
  { name: 'Gel' },
  { name: 'Gel', quantity: 1.5 },
  { name: 'Gel', quantity: 0 },
  { quantity: 2 },
])(
  'rejects the entire receipt when the second item is incomplete or invalid %#',
  async (second) => {
    vi.stubGlobal('fetch', async () =>
      Response.json({
        id: 'ticket',
        pickupAt,
        pickupTimezone: 'Europe/Warsaw',
        currency: 'PLN',
        totalGrosze: 300,
        items: [{ name: 'Oil', quantity: 1 }, second],
      }),
    );
    await expect(orderPickup('studio', body, 'basket')).rejects.toThrow(SyntaxError);
  },
);
