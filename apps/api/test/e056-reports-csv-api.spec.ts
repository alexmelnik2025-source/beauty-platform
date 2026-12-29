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

it('keeps salon-local sales and totals after erasure and refuses another salon all three files', async () => {
  await resetState(ctx);
  const owner = await signUp(ctx, 'owner@example.com');
  const { orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Barber');
  const stranger = await signUp(ctx, 'other@example.com');
  const other = await createOrgWithLocation(ctx, stranger, 'Other');
  const base = `/v1/organizations/${orgId}/locations/${locationId}/reports`;
  const foreign = `/v1/organizations/${other.orgId}/locations/${locationId}/reports`;
  const day = '2026-03-29';
  const query = { from: day, to: day, locale: 'en' };
  const download = async (path: string) =>
    (
      await ctx
        .http()
        .get(base + path)
        .set(owner.auth)
        .query(query)
        .expect(200)
    ).text;

  await ctx.prisma.location.update({
    where: { id: locationId },
    data: { currency: 'HUF', timezone: 'Europe/Budapest' },
  });
  const customer = await ctx.prisma.customer.create({
    data: { organizationId: orgId, name: 'Jan, Nowak', phone: '+48600000002' },
  });
  const staff = await ctx.prisma.staffMember.create({ data: { locationId, displayName: 'Anna' } });
  const service = await ctx.prisma.service.create({
    data: { locationId, name: 'Cut, wash', durationMinutes: 30, priceGrosze: 12345 },
  });
  // Midnight belongs to the previous UTC date. The clock skips 02:00 the same morning.
  const startAt = new Date('2026-03-28T23:15:00Z');
  const endAt = new Date('2026-03-28T23:45:00Z');
  const visit = await ctx.prisma.appointment.create({
    data: {
      locationId,
      customerId: customer.id,
      staffId: staff.id,
      serviceId: service.id,
      status: 'completed',
      source: 'manual',
      startAt,
      endAt,
      blockedUntil: endAt,
      durationMinutes: 30,
      bufferMinutes: 0,
      paidAt: endAt,
      paymentMethod: 'cash',
      priceGrosze: service.priceGrosze,
      discountGrosze: 101,
    },
  });
  const product = await ctx.prisma.product.create({
    data: { locationId, name: 'Gel, 50 ml', priceGrosze: 105 },
  });
  await ctx.prisma.productSale.create({
    data: {
      locationId,
      appointmentId: visit.id,
      productId: product.id,
      name: product.name,
      quantity: 2,
      unitPriceGrosze: product.priceGrosze,
    },
  });
  await ctx.prisma.stockMovement.create({
    data: {
      productId: product.id,
      kind: 'write_off',
      change: -1,
      quantityAfter: 0,
      note: 'Damaged,=1+2,return',
      createdAt: new Date('2026-03-29T01:15:00Z'),
    },
  });

  const visits = await download('/visits-csv');
  expect(visits).toContain(`${day};00:15;Anna;"Cut, wash";"Jan, Nowak";`);
  expect(visits).not.toContain(customer.phone);
  await ctx
    .http()
    .post(`/v1/organizations/${orgId}/customers/${customer.id}/anonymize`)
    .set(owner.auth)
    .send({ version: customer.version })
    .expect(200);

  const erased = await download('/visits-csv');
  expect(erased).not.toContain('Nowak');
  expect(erased).not.toContain(customer.phone);
  const products = await download('/products-csv');
  expect(products).toContain(`${day};00:15;Anna;"Gel, 50 ml";2;1.05;2.10;`);
  const stock = await download('/stock-history-csv');
  expect(stock).toContain(`${day};03:15;"Gel, 50 ml";Write-off;-1;0;;"Damaged,=1+2,return"`);

  const { body } = await ctx
    .http()
    .get(base)
    .set(owner.auth)
    .query({ from: day, to: day })
    .expect(200);
  expect(body.location.currency).toBe('HUF');
  expect(body.totals.revenueGrosze).toBe(12244);
  expect(body.products.totalGrosze).toBe(210);
  expect(erased).toContain(';123.45;1.01;122.44;yes;');
  expect(products).toContain('Total;;;;2;;2.10;');

  for (const [path, original] of [
    ['/visits-csv', erased],
    ['/products-csv', products],
    ['/stock-history-csv', stock],
  ] as const) {
    await ctx
      .http()
      .get(foreign + path)
      .set(stranger.auth)
      .query(query)
      .expect(404);
    expect(await download(path)).toBe(original);
  }
});
