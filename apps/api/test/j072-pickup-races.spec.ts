import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import { ReservationsService } from '../src/shop/reservations.service';
import {
  createOrgWithLocation,
  createTestApp,
  LEGAL_TEXTS,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/**
 * J072: an order to collect at the salon ended from several sides at the same moment. However the
 * race goes, it ends once: either sold (the pieces left the stock) or cancelled (all are free).
 */

const TZ = 'Europe/Warsaw';
const EMAIL = 'anna@example.org';
const STOCK = 5;

let ctx: TestContext;
let owner: SignedInUser;
let locationId: string;
let slug: string;
let base: string;
let productId: string;
let buyer: { Authorization: string };
let pickupAt: string;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.org');
  const org = await createOrgWithLocation(ctx, owner, 'Salon');
  ({ locationId, slug } = org);
  base = `/v1/organizations/${org.orgId}/locations/${locationId}`;
  const { version } = (await ctx.http().get(base).set(owner.auth).expect(200)).body;
  await ctx
    .http()
    .patch(base)
    .set(owner.auth)
    .send({
      version,
      ...LEGAL_TEXTS,
      onlineBookingEnabled: true,
      shopFulfillment: ['pickup_at_salon'],
    })
    .expect(200);
  const make = async (path: string, body: object): Promise<string> =>
    (await ctx.http().post(`${base}/${path}`).set(owner.auth).send(body).expect(201)).body.id;
  productId = await make('products', {
    name: 'Wosk',
    priceGrosze: 3000,
    stockQuantity: STOCK,
    inSalonShop: true,
  });
  const service = await make('services', { name: 'Cut', durationMinutes: 30, priceGrosze: 1000 });
  const staffId = await make('staff', { displayName: 'Ola', serviceIds: [service] });
  const date = addDays(localToday(Date.now(), TZ), 1);
  await ctx.prisma.workingHoursOverride.create({
    data: { staffId, date: new Date(date), startMinute: 600, endMinute: 660 },
  });
  pickupAt = new Date(zonedToInstant(date, 600, TZ)).toISOString();
  await ctx.http().post('/v1/client/auth/code').send({ email: EMAIL }).expect(202);
  const code = ctx.mail.lastTo(EMAIL)!.text.match(/\b\d{6}\b/)![0];
  const session = await ctx
    .http()
    .post('/v1/client/auth/verify')
    .send({ email: EMAIL, code, clientType: 'mobile' })
    .expect(200);
  buyer = { Authorization: `Bearer ${session.body.token}` };
});

const order = async (quantity: number): Promise<string> =>
  (
    await ctx
      .http()
      .post(`/v1/client/locations/${slug}/shop/pickups`)
      .set(buyer)
      .set('idempotency-key', randomUUID())
      .send({ pickupAt, items: [{ productId, quantity }] })
      .expect(201)
  ).body.id;

const salon = async (id: string, status: string) =>
  (await ctx.http().post(`${base}/shop/orders/${id}/status`).set(owner.auth).send({ status }))
    .status;

const client = async (id: string, change: object) =>
  (await ctx.http().patch(`/v1/client/shop/pickups/${id}`).set(buyer).send(change)).status;

const held = async () =>
  (await ctx.app.get(ReservationsService).heldByProduct([productId])).get(productId) ?? 0;

/** The order, and what the stock and its journals say about it. */
async function outcome(id: string) {
  const [row, product, sales, movements] = await Promise.all([
    ctx.prisma.shopOrder.findUniqueOrThrow({ where: { id } }),
    ctx.prisma.product.findUniqueOrThrow({ where: { id: productId } }),
    ctx.prisma.productSale.aggregate({ _sum: { quantity: true } }),
    ctx.prisma.stockMovement.aggregate({ where: { kind: 'sale' }, _sum: { change: true } }),
  ]);
  return {
    row,
    stock: product.stockQuantity,
    sold: sales._sum.quantity ?? 0,
    journal: movements._sum.change ?? 0,
  };
}

describe('J072: one pickup ended from several sides at once', () => {
  it('the client cancels while the salon hands it over: one of them succeeds', async () => {
    let sold = 0;
    for (let round = 0; round < 4; round++) {
      const id = await order(1);
      const cancelling = client(id, { status: 'cancelled' });
      const [handed, cancelled] = await Promise.all([salon(id, 'delivered'), cancelling]);
      expect([handed, cancelled].sort()).toEqual([200, 409]);
      if (handed === 200) sold += 1;
      const end = await outcome(id);
      expect(end).toMatchObject({ stock: STOCK - sold, sold, journal: 0 - sold });
      expect(end.row.status).toBe(handed === 200 ? 'delivered' : 'cancelled');
      expect(end.row.deliveredAt === null).toBe(handed !== 200);
      expect(end.row.cancelledAt === null).toBe(handed === 200);
      expect(await held()).toBe(0);
    }
  });

  it('the hourly round expires it while the salon hands it over: sold once or free again', async () => {
    const reservations = ctx.app.get(ReservationsService);
    let sold = 0;
    for (let round = 0; round < 4; round++) {
      const id = await order(1);
      await ctx.prisma.shopOrder.update({
        where: { id },
        data: { pickupAt: new Date(Date.now() - 60 * 86_400_000) },
      });
      const [handed, expired] = await Promise.all([
        salon(id, 'delivered'),
        reservations.expireOverdue(),
      ]);
      expect([handed, expired]).toEqual(handed === 200 ? [200, 0] : [409, 1]);
      if (handed === 200) sold += 1;
      const end = await outcome(id);
      expect(end).toMatchObject({ stock: STOCK - sold, sold, journal: 0 - sold });
      expect(end.row.status).toBe(handed === 200 ? 'delivered' : 'cancelled');
      expect(await held()).toBe(0);
    }
  });

  it('two orders of the same product: cancelling one while the other is handed over keeps the last pieces right', async () => {
    const [first, second] = [await order(2), await order(3)];
    expect(await held()).toBe(STOCK);
    expect(
      await Promise.all([salon(first, 'delivered'), client(second, { status: 'cancelled' })]),
    ).toEqual([200, 200]);
    expect(await outcome(first)).toMatchObject({ stock: 3, sold: 2, journal: -2 });
    expect(await held()).toBe(0);
    // Everything freed can be ordered again, and not a piece more.
    await order(3);
    expect(await held()).toBe(3);
    await expect(order(1)).rejects.toThrow('409');
  });
});
