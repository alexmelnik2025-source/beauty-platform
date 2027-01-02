import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { hashToken } from '../src/common/crypto';
import { marketHome } from '../src/shop/market-home';
import { HOME_LIMIT, homeQuery, marketHomeSchema } from '../src/shop/market-home.schemas';

const email = 'visitor@example.com';
const person = { id: randomUUID(), email, market: { country: 'PL', city: null } };
const market = { countryCode: 'PL', currency: 'PLN', currencyPrecision: 2 };
const shop = { slug: 'north', name: 'North', city: 'Warszawa' };
function product(locationId: string, name: string) {
  return {
    id: randomUUID(),
    locationId,
    name,
    marketOfferId: randomUUID(),
    variantLabel: null,
    priceGrosze: 2350,
    currency: 'PLN',
    stockQuantity: 1,
    catalogProduct: { id: randomUUID(), brand: null, photo: null },
    location: shop,
    sellerOffer: { sellerId: randomUUID(), variantId: randomUUID() },
  };
}
function fixture() {
  const locationId = randomUUID();
  const offer = product(locationId, 'Comb');
  const customerId = randomUUID();
  const staffId = randomUUID();
  const recommendation = {
    id: randomUUID(),
    recipientHash: hashToken(email),
    customerId,
    staffId,
    items: [{ marketOfferId: offer.marketOfferId, ...offer.sellerOffer }],
  };
  const last = {
    id: randomUUID(),
    status: 'completed',
    startAt: new Date(0),
    locationId,
    customerId,
    staffId,
    customer: { organizationId: 'org' },
    location: { organizationId: 'org', timezone: 'Europe/Warsaw' },
    staff: { displayName: 'Ola' },
    recommendation,
  };
  const next = {
    ...last,
    id: randomUUID(),
    status: 'confirmed',
    startAt: new Date(Date.now() + 86400000),
  };
  const order = { locationId, deliveredAt: new Date(), createdAt: new Date() };
  const db = {
    countrySettings: { findMany: async () => [market] },
    clientSession: { findUnique: vi.fn().mockResolvedValue({ person }) },
    appointment: { findMany: vi.fn(async () => [last, next]) },
    shopOrderItem: {
      findMany: vi.fn(async () => [
        { order, productId: offer.id },
        { order, productId: offer.id },
      ]),
    },
    productSale: { findMany: vi.fn().mockResolvedValue([]) },
    location: { findMany: vi.fn() },
    product: { findMany: async () => [offer] },
    $queryRaw: vi.fn().mockResolvedValue([]),
  };
  db.location.findMany.mockResolvedValue([{ id: locationId, products: [offer] }]);
  const home = (query: object = {}, token?: string) =>
    marketHome(db as never, homeQuery.parse(query), token);
  return { home, db, last, next, offer, recommendation };
}

it('accepts only location filters, never a caller-selected identity or an invalid position', () => {
  for (const query of [
    { email },
    { personId: person.id },
    { customerId: randomUUID() },
    { near: '91,20' },
    { city: 'a\0b' },
  ]) {
    expect(homeQuery.safeParse(query).success).toBe(false);
  }
  expect(homeQuery.parse({ near: '52.1,21' }).near).toEqual({ latitude: 52.1, longitude: 21 });
});

it('does not read personal history without a live client session or invent a default section', async () => {
  const { home, db } = fixture();
  expect(await home()).toEqual({});
  expect(db.clientSession.findUnique).not.toHaveBeenCalled();
  db.clientSession.findUnique.mockResolvedValueOnce(null);
  expect(await home({}, 'expired')).toEqual({});
  expect(db.clientSession.findUnique).toHaveBeenCalledWith(
    expect.objectContaining({
      where: { tokenHash: hashToken('expired'), expiresAt: { gt: expect.any(Date) } },
    }),
  );
  expect(db.appointment.findMany).not.toHaveBeenCalled();
  expect(db.shopOrderItem.findMany).not.toHaveBeenCalled();
  expect(db.productSale.findMany).not.toHaveBeenCalled();
});

it('keeps recommendations and purchases distinct and returns one current price per purchased offer', async () => {
  const { db, home, last, next, offer, recommendation } = fixture();
  const result = marketHomeSchema.parse(await home({}, 'client'));
  expect(result.nextVisit?.appointmentId).toBe(next.id);
  expect(result.masterPicks).toMatchObject({
    appointmentId: last.id,
    staff: 'Ola',
    recommendationId: recommendation.id,
  });
  expect(result.buyAgain).toMatchObject([
    { priceGrosze: 2350, marketOfferId: offer.marketOfferId },
  ]);
  expect(result).not.toHaveProperty('nearby');
  expect(db.appointment.findMany).toHaveBeenCalledWith(
    expect.objectContaining({
      where: expect.objectContaining({
        customer: { email, anonymizedAt: null },
        OR: expect.arrayContaining([
          expect.objectContaining({
            status: 'completed',
            recommendation: { recipientHash: hashToken(email) },
          }),
        ]),
      }),
    }),
  );
  expect(db.shopOrderItem.findMany).toHaveBeenCalledWith(
    expect.objectContaining({
      where: expect.objectContaining({
        order: {
          status: 'delivered',
          OR: [{ personId: person.id }, { personId: null, pickupAt: { not: null }, email }],
        },
      }),
    }),
  );
});

it.each(['customerId', 'staffId', 'sellerId', 'variantId'] as const)(
  'does not transfer a pick after a change of %s',
  async (key) => {
    const { home, recommendation } = fixture();
    if (key === 'customerId' || key === 'staffId') recommendation[key] = randomUUID();
    else recommendation.items[0]![key] = randomUUID();
    expect(await home({}, 'client')).not.toHaveProperty('masterPicks');
  },
);

it('omits all empty sections after the last piece has been put aside', async () => {
  const { home, db, offer } = fixture();
  db.$queryRaw.mockResolvedValue([{ product_id: offer.id, held: 1n }]);
  expect(await home({ city: 'Warszawa' }, 'client')).toEqual({});
  expect(marketHomeSchema.safeParse({ nearby: [] }).success).toBe(false);
});

it('checks the next page before skipping an earlier visit with fully reserved offers', async () => {
  const { home, db, offer, next } = fixture();
  const page = Array.from({ length: HOME_LIMIT }, () => product(next.locationId, 'Brush'));
  db.$queryRaw.mockResolvedValue(page.map((p) => ({ product_id: p.id, held: 1n })));
  db.location.findMany.mockResolvedValueOnce([{ id: next.locationId, products: page }]);
  const result = await home({}, 'client');
  expect(result.nextVisit?.items).toMatchObject([{ productId: offer.id }]);
  expect(db.location.findMany).toHaveBeenCalledTimes(2);
});

it('orders guest pickup offers by distance, independent of price, name and database order', async () => {
  const { home, db } = fixture();
  const far = product('far', 'A'),
    near = product('near', 'Z');
  far.priceGrosze = 100;
  db.location.findMany
    .mockResolvedValueOnce([
      { id: 'far', latitude: 52.02, longitude: 21 },
      { id: 'near', latitude: 52, longitude: 21 },
    ])
    .mockResolvedValueOnce([
      { id: 'far', products: [far] },
      { id: 'near', products: [near] },
    ]);
  const result = marketHomeSchema.parse(await home({ near: '52,21' }));
  expect(Object.keys(result)).toEqual(['nearby']);
  expect(result.nearby).toMatchObject([
    { name: 'Z', distanceKm: 0 },
    { name: 'A', distanceKm: 2.2 },
  ]);
});

it('rejects a conflicting buyer country and does not fall back to Poland for a closed market', async () => {
  const { home, db } = fixture();
  await expect(home({ country: 'DE' }, 'client')).rejects.toMatchObject({
    code: 'VALIDATION_ERROR',
  });
  expect(await home({ country: 'DE', city: 'Warszawa' })).toEqual({});
  expect(db.location.findMany).not.toHaveBeenCalled();
});

it('limits nearby pickup to the saved city when no location was supplied', async () => {
  const { home, db } = fixture();
  db.clientSession.findUnique.mockResolvedValueOnce({
    person: { ...person, market: { country: 'PL', city: 'City_1' } },
  });
  await home({}, 'client');
  expect(db.location.findMany).toHaveBeenCalledWith(
    expect.objectContaining({
      where: expect.objectContaining({ city: { equals: 'City\\_1', mode: 'insensitive' } }),
    }),
  );
});

it('discards visits and sales linked to a card from another organization', async () => {
  const { home, db, last, offer } = fixture();
  last.customer.organizationId = 'other';
  db.shopOrderItem.findMany.mockResolvedValue([]);
  db.productSale.findMany.mockResolvedValue([
    {
      productId: offer.id,
      locationId: offer.locationId,
      createdAt: new Date(),
      location: last.location,
      appointment: { customer: last.customer, locationId: offer.locationId },
    },
  ]);
  expect(await home({}, 'client')).toEqual({});
});
