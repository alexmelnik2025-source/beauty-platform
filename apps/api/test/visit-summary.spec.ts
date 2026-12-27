import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { OutboxService } from '../src/booking/outbox.service';
import { APP_CONFIG } from '../src/config/config';
import { visitSummaryMessages } from '../src/visit-summary/visit-summary';
import { VisitSummaryService } from '../src/visit-summary/visit-summary.service';
import {
  createOrgWithLocation,
  createTestApp,
  resetState,
  signUp,
  type TestContext,
} from './helpers';

const email = 'visitor@example.com';
const config = { APP_WEB_URL: 'https://example.com' };
let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
});

async function fixture(endAt = new Date(Date.now() - 3 * 3600000)) {
  const db = ctx.prisma;
  const owner = await signUp(ctx, 'owner@example.com');
  const { orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Salon');
  const customer = await db.customer.create({
    data: { organizationId: orgId, name: 'Eva', phone: '+48600700800', email, locale: 'en' },
  });
  const staff = await db.staffMember.create({
    data: { locationId, displayName: 'Anna', userId: owner.userId },
  });
  const service = await db.service.create({
    data: { locationId, name: 'Cut', durationMinutes: 30, priceGrosze: 9000 },
  });
  const product = await db.product.create({
    data: { locationId, name: 'Wax', priceGrosze: 3250, inSalonShop: true },
  });
  const visit = await db.appointment.create({
    data: {
      locationId,
      staffId: staff.id,
      serviceId: service.id,
      customerId: customer.id,
      locale: 'en',
      source: 'manual',
      status: 'completed',
      durationMinutes: 30,
      bufferMinutes: 0,
      startAt: new Date(+endAt - 1800000),
      endAt,
      blockedUntil: endAt,
      priceGrosze: 9000,
      usedProducts: { create: { productId: product.id } },
    },
  });
  const erase = () =>
    ctx
      .http()
      .post(`/v1/organizations/${orgId}/customers/${customer.id}/anonymize`)
      .set(owner.auth)
      .send({ version: customer.version })
      .expect(200);
  return { owner, locationId, orgId, product, payload: { appointmentId: visit.id }, erase };
}

it('shows the same variant photo and current price as the linked product list', async () => {
  const { locationId, product, payload } = await fixture();
  const card = await ctx.prisma.catalogProduct.create({ data: { name: 'Wax' } });
  const data = { locationId, contentType: 'image/webp', sizeBytes: 1, data: Buffer.from('x') };
  await ctx.prisma.photo.create({ data: { ...data, catalogProductId: card.id } });
  const variant = await ctx.prisma.photo.create({ data: { ...data, galleryCardId: card.id } });
  await ctx.prisma.product.update({
    where: { id: product.id },
    data: { catalogProductId: card.id, variantPhotoId: variant.id },
  });
  await ctx.prisma.appointment.update({
    where: { id: payload.appointmentId },
    data: { discountGrosze: 500, tipGrosze: 200, bonusServiceGrosze: 100 },
  });
  const summary = await visitSummaryMessages(ctx.prisma, config, payload);
  const url = new URL(summary!.mail.actions![0]!.url);
  const token = url.pathname.split('/').pop();
  const used = await ctx.http().get(`/v1/public/appointments/${token}/products/used`).expect(200);
  expect(used.body.products[0]).toMatchObject({ photoId: variant.id, priceGrosze: 3250 });
  expect(summary!.mail.items![0]!.imageUrl).toBe(
    `${config.APP_WEB_URL}/v1/public/photos/${variant.id}`,
  );
  expect(summary!.mail.items![0]!.line).toContain('32,50');
});

it('does not reissue a link when erasure finishes during message preparation', async () => {
  const { payload, erase } = await fixture();
  // Let the real erasure request finish after the worker has loaded the visit.
  const worker = ctx.prisma.$extends({
    query: {
      person: {
        async findUnique({ args, query }) {
          await erase();
          return query(args);
        },
      },
    },
  });
  const summary = await visitSummaryMessages(
    worker as unknown as typeof ctx.prisma,
    config,
    payload,
  );
  expect(await ctx.prisma.appointmentAccessToken.count({ where: payload })).toBe(0);
  expect(summary).toBeNull();
});

it('queues and sends exactly one English email for a free visit across two workers', async () => {
  const { payload } = await fixture();
  await ctx.prisma.appointment.update({
    where: { id: payload.appointmentId },
    data: { priceGrosze: 0 },
  });
  const workers = [
    ctx.app.get(VisitSummaryService),
    new VisitSummaryService(ctx.prisma, ctx.app.get(APP_CONFIG)),
  ];
  expect((await Promise.all(workers.map((worker) => worker.run()))).sort()).toEqual([0, 1]);
  await ctx.app.get(OutboxService).drain();
  expect(ctx.mail.sent.filter((m) => m.to === email)).toEqual([
    expect.objectContaining({
      lang: 'en',
      subject: expect.stringContaining('What we styled you with'),
    }),
  ]);
});

it('rechecks the account preference before sending a queued summary', async () => {
  await fixture();
  expect(await ctx.app.get(VisitSummaryService).run()).toBe(1);
  await ctx.prisma.person.create({ data: { email, receiveVisitSummary: false } });
  await ctx.app.get(OutboxService).drain();
  expect(ctx.mail.lastTo(email)).toBeUndefined();
  expect(await ctx.prisma.appointmentAccessToken.count()).toBe(0);
});

it('keeps the product price after refund and revokes the existing link on erasure', async () => {
  const { owner, locationId, orgId, payload, erase } = await fixture();
  const url = `/v1/organizations/${orgId}/locations/${locationId}/appointments/${payload.appointmentId}/payment`;
  const paid = await ctx
    .http()
    .post(url)
    .set(owner.auth)
    .send({ version: 1, paid: true })
    .expect(200);
  await ctx
    .http()
    .post(url)
    .set(owner.auth)
    .send({ version: paid.body.version, paid: false })
    .expect(200);
  const summary = await visitSummaryMessages(ctx.prisma, config, payload);
  expect(summary!.mail.items![0]!.line).toContain('32,50');
  const token = new URL(summary!.mail.actions![0]!.url).pathname.split('/').pop();
  const path = `/v1/public/appointments/${token}/products/used`;
  await ctx.http().get(path).expect(200);
  await erase();
  await ctx.http().get(path).expect(404);
  expect(await visitSummaryMessages(ctx.prisma, config, payload)).toBeNull();
});

it('rejects a product from a different salon without changing the visit', async () => {
  const { owner, locationId, orgId, payload, product } = await fixture();
  const other = await createOrgWithLocation(ctx, await signUp(ctx, 'second@example.com'), 'Other');
  const foreign = await ctx.prisma.product.create({
    data: { locationId: other.locationId, name: 'Other', priceGrosze: 100 },
  });
  await ctx
    .http()
    .put(
      `/v1/organizations/${orgId}/locations/${locationId}/appointments/${payload.appointmentId}/used-products/${foreign.id}`,
    )
    .set(owner.auth)
    .send({ used: true })
    .expect(404);
  expect(await ctx.prisma.visitUsedProduct.findMany({ where: payload })).toEqual([
    { ...payload, productId: product.id },
  ]);
});

it.each([
  ['2025-03-01T12:00:00+01:00', '2025-03-31T13:00:00+02:00'],
  ['2025-10-01T12:00:00+02:00', '2025-10-31T11:00:00+01:00'],
])('expires after 30 elapsed days across a Warsaw clock change from %s', async (start, expiry) => {
  const { payload } = await fixture(new Date(start));
  const deadline = new Date(expiry);
  const summary = await visitSummaryMessages(ctx.prisma, config, payload, new Date(+deadline - 1));
  const link = await ctx.prisma.appointmentAccessToken.findFirstOrThrow({ where: payload });
  expect(link.expiresAt).toEqual(deadline);
  expect(await visitSummaryMessages(ctx.prisma, config, payload, deadline)).toBeNull();
  const token = new URL(summary!.mail.actions![0]!.url).pathname.split('/').pop();
  await ctx.http().get(`/v1/public/appointments/${token}/products/used`).expect(404);
});
