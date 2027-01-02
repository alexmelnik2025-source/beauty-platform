import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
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
});
afterAll(async () => {
  await ctx.app.close();
});

it('reports December without reloading every returning client visit or every old sale', async () => {
  await resetState(ctx);
  const owner = await signUp(ctx, 'owner@example.com');
  const { orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Barber');
  const db = ctx.prisma;
  const { id: staffId } = await db.staffMember.create({
    data: { locationId, displayName: 'Anna' },
  });
  const service = { locationId, durationMinutes: 30, priceGrosze: 8000, bufferMinutes: 0 };
  const { id: serviceId } = await db.service.create({ data: { ...service, name: 'Cut' } });
  const customers = Array.from({ length: 500 }, (_, i) => ({
    id: randomUUID(),
    organizationId: orgId,
    name: 'Client ' + i,
    phone: '+48600' + String(i).padStart(6, '0'),
  }));
  await db.customer.createMany({ data: customers });
  const products = Array.from({ length: 300 }, (_, i) => ({
    id: randomUUID(),
    locationId,
    name: 'Product ' + i,
    stockQuantity: 2,
    priceGrosze: 1000,
  }));
  await db.product.createMany({ data: products });
  for (let month = 0; month < 12; month++) {
    const visits = customers.map(({ id: customerId }, i) => {
      const startAt = new Date(Date.UTC(2025, month, 1 + Math.floor(i / 20), 7, (i % 20) * 30));
      const endAt = new Date(startAt.getTime() + 1800000);
      return {
        ...service,
        id: randomUUID(),
        staffId,
        serviceId,
        customerId,
        startAt,
        endAt,
        blockedUntil: endAt,
        status: 'completed' as const,
        source: 'online' as const,
      };
    });
    await db.appointment.createMany({ data: visits });
    if (month < 11)
      await db.productSale.createMany({
        data: products.map((p, i) => ({
          locationId,
          productId: p.id,
          appointmentId: visits[i]!.id,
          name: p.name,
          quantity: 1,
          unitPriceGrosze: p.priceGrosze,
        })),
      });
  }
  let queries = 0;
  // PrismaService emits one event per SQL statement, including relation reads.
  (db as unknown as { $on(event: 'query', listener: () => void): void }).$on('query', () => {
    queries++;
  });
  const benchmark = process.env.K14_BENCHMARK === '1';
  for (let run = 0; run < (benchmark ? 6 : 1); run++) {
    queries = 0;
    const start = performance.now();
    const { body } = await ctx
      .http()
      .get(`/v1/organizations/${orgId}/locations/${locationId}/reports`)
      .set(owner.auth)
      .query({ from: '2025-12-01', to: '2025-12-31' })
      .expect(200);
    if (benchmark)
      process.stdout.write(
        `K14 run ${run} ${Math.round(performance.now() - start)} ms ${queries} queries\n`,
      );
    expect(body.totals).toMatchObject({ clients: 500, newClients: 0, completed: 500 });
    expect(body.newcomers.clients).toBe(0);
    expect(body.returnInterval).toMatchObject({ intervals: 500, averageDays: 30, medianDays: 30 });
    expect(body.idleProducts.quantity).toBe(600);
    expect(body.idleProducts.items).toContainEqual({
      name: 'Product 0',
      stock: 2,
      valueGrosze: 2000,
      lastSoldOn: '2025-11-01',
    });
  }
  // Previously 67, including two extra visit histories and the sales history. One more since the
  // months keep the percent on products they had: the history of those percents, read once.
  // The paid bills that were corrected and the sales without a visit are read by the report as well
  // (N41, N42): a fixed number of reads, however many visits, clients and sales there are.
  expect(queries).toBeGreaterThan(0);
  expect(queries).toBeLessThanOrEqual(78);
}, 60000);
