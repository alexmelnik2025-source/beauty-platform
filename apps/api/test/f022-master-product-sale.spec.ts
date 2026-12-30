import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { localToday, zonedToInstant } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  resetState,
  signUp,
  type TestContext,
} from './helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestApp();
  await resetState(ctx);
});
afterAll(async () => {
  await ctx.app.close();
});

it('rounds product commission once across sales and recalculates it after cancellation', async () => {
  const owner = await signUp(ctx, 'owner@example.com');
  const specialist = await signUp(ctx, 'anna@example.com');
  const { orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Studio');
  const base = `/v1/organizations/${orgId}/locations/${locationId}`;
  await ctx.prisma.membership.create({
    data: {
      organizationId: orgId,
      userId: specialist.userId,
      role: 'staff',
      locations: { create: { locationId } },
      permissionOverrides: { viewOwnEarnings: true },
    },
  });
  const { id: staffId } = await ctx.prisma.staffMember.create({
    data: { locationId, displayName: 'Anna', userId: specialist.userId },
  });
  await ctx
    .http()
    .put(`${base}/reports/commissions/${staffId}`)
    .set(owner.auth)
    .send({ commissionPercent: 40, productCommissionPercent: 12.5 })
    .expect(200);
  const service = await ctx
    .http()
    .post(`${base}/services`)
    .set(owner.auth)
    .send({ name: 'Cut', durationMinutes: 30, priceGrosze: 10000 })
    .expect(201);
  const product = await ctx
    .http()
    .post(`${base}/products`)
    .set(owner.auth)
    .send({ name: 'Oil', priceGrosze: 1997, stockQuantity: 3 })
    .expect(201);
  const productId = product.body.id;
  const tz = 'Europe/Warsaw';
  const date = localToday(Date.now(), tz);
  const startAt = new Date(zonedToInstant(date, 600, tz));
  const endAt = new Date(+startAt + 30 * 60000);
  const customer = await ctx.prisma.customer.create({
    data: { organizationId: orgId, name: 'Adam', phone: '+48500100200' },
  });
  const { id: appointmentId } = await ctx.prisma.appointment.create({
    data: {
      locationId,
      staffId,
      serviceId: service.body.id,
      customerId: customer.id,
      status: 'completed',
      source: 'manual',
      startAt,
      endAt,
      blockedUntil: endAt,
      bufferMinutes: 0,
      durationMinutes: 30,
      priceGrosze: 10000,
      paidAt: endAt,
      paymentMethod: 'card',
    },
  });
  const sell = (available: number) =>
    ctx
      .http()
      .post(base + '/counter-sales')
      .set(specialist.auth)
      .set('Idempotency-Key', randomUUID())
      .send({
        appointmentId,
        paymentMethod: 'blik',
        items: [{ productId, quantity: 1, unitPriceGrosze: 1997, available }],
      })
      .expect(201);

  async function checkEarningsAndStock(quantity: number, productCommissionGrosze: number) {
    const productsGrosze = quantity * 1997;
    const payoutGrosze = 4000 + productCommissionGrosze;
    const share = { productsGrosze, productCommissionGrosze };
    const pay = { ...share, commissionGrosze: 4000, payoutGrosze };
    const day = `${base}/reports/day-summary?date=${date}`;
    const statement = await ctx
      .http()
      .get(`${base}/my-statement?month=${date.slice(0, 7)}`)
      .set(specialist.auth)
      .expect(200);
    expect(statement.body).toMatchObject(share);
    const own = await ctx.http().get(day).set(specialist.auth).expect(200);
    expect(own.body).toMatchObject({ scope: 'own', staff: [{ id: staffId, ...pay }] });
    const report = await ctx
      .http()
      .get(`${base}/reports?from=${date}&to=${date}`)
      .set(owner.auth)
      .expect(200);
    expect(report.body).toMatchObject({
      ownerEarningsGrosze: 10000 + productsGrosze - payoutGrosze,
      payouts: [{ staffId, productCommissionPercent: 12.5, ...pay }],
    });
    const stock = await ctx.prisma.product.findUniqueOrThrow({ where: { id: productId } });
    expect(stock.stockQuantity).toBe(3 - quantity);
  }

  await sell(3);
  const second = await sell(2);
  const otherOwner = await signUp(ctx, 'other@example.com');
  const other = await createOrgWithLocation(ctx, otherOwner, 'Other');
  const otherBase = `/v1/organizations/${other.orgId}/locations/${other.locationId}`;
  await ctx
    .http()
    .post(`${otherBase}/counter-sales/${second.body.id}/cancel`)
    .set(otherOwner.auth)
    .expect(404);

  // 3994 × 12.5% rounds to 499 grosze, whereas two separately rounded shares add up to 500.
  await checkEarningsAndStock(2, 499);
  await ctx
    .http()
    .post(`${base}/counter-sales/${second.body.id}/cancel`)
    .set(specialist.auth)
    .expect(200);
  await checkEarningsAndStock(1, 250);
});
