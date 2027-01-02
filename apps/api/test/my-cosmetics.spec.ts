import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { myCosmeticsSchema } from '../src/shop/my-cosmetics.schemas';
import { createTestApp, resetState, signUp, type TestContext } from './helpers';
import { clientLogin, createOffer, openSalon, type Auth, type Salon } from './market-fixture';

const path = '/v1/client/cosmetics';
const email = 'visitor@example.com';
let ctx: TestContext;
let salon: Salon;
let client: Auth;
let customerId: string;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  salon = await openSalon(ctx, await signUp(ctx, 'owner@example.com'), 'North');
  await ctx.prisma.staffMember.update({
    where: { id: salon.staffId },
    data: { userId: salon.owner.userId },
  });
  client = await clientLogin(ctx, email);
  customerId = (
    await ctx.prisma.customer.create({
      data: { organizationId: salon.orgId, name: 'Ewa', email, phone: '+48600700800' },
    })
  ).id;
});

async function visit(daysAgo: number, customer = customerId) {
  const { staffId, locationId } = salon;
  const service = await ctx.prisma.service.findFirstOrThrow({ where: { locationId } });
  const startAt = new Date(Date.now() - daysAgo * 86400000);
  const endAt = new Date(+startAt + 1800000);
  return ctx.prisma.appointment.create({
    data: {
      locationId,
      staffId,
      serviceId: service.id,
      customerId: customer,
      status: 'completed',
      source: 'manual',
      startAt,
      endAt,
      blockedUntil: endAt,
      priceGrosze: 9000,
      durationMinutes: 30,
      bufferMinutes: 0,
    },
  });
}
const use = (appointmentId: string, productId: string) =>
  ctx.prisma.visitUsedProduct.create({ data: { appointmentId, productId } });
const advise = (id: string, marketOfferId: string) =>
  ctx
    .http()
    .post(`/v1/organizations/${salon.orgId}/locations/${salon.locationId}/appointments/${id}/picks`)
    .set(salon.owner.auth)
    .send({ marketOfferIds: [marketOfferId] })
    .expect(201);
const buy = (appointmentId: string, productId: string) =>
  ctx.prisma.productSale.create({
    data: {
      appointmentId,
      locationId: salon.locationId,
      productId,
      name: 'Old name',
      quantity: 1,
      unitPriceGrosze: 1200,
    },
  });
async function read(auth = client) {
  const { body } = await ctx.http().get(path).set(auth).expect(200);
  return myCosmeticsSchema.parse(body);
}

it('keeps what was used, recommended and bought apart, each once and the latest first', async () => {
  const [paste, oil, wax] = [
    await createOffer(ctx, salon, 'Paste', 4200),
    await createOffer(ctx, salon, 'Oil', 5400),
    await createOffer(ctx, salon, 'Wax', 3800),
  ];
  const first = await visit(20);
  const last = await visit(5);
  await use(first.id, paste.id);
  await use(first.id, wax.id);
  await use(last.id, paste.id);
  await advise(last.id, oil.marketOfferId);
  await buy(first.id, wax.id);

  const mine = await read();
  expect(mine.used.map((p) => [p.name, p.appointmentId, p.staff])).toEqual([
    ['Paste', last.id, 'Kasia'],
    ['Wax', first.id, 'Kasia'],
  ]);
  expect(mine.recommended).toMatchObject([
    { name: 'Oil', appointmentId: last.id, offer: { productId: oil.id, priceGrosze: 5400 } },
  ]);
  expect(mine.bought).toMatchObject([{ name: 'Wax', offer: { priceGrosze: 3800 } }]);
});

it('keeps a product that is no longer on sale, without an offer', async () => {
  const paste = await createOffer(ctx, salon, 'Paste', 4200);
  const last = await visit(5);
  await use(last.id, paste.id);
  await buy(last.id, paste.id);
  await ctx.prisma.product.update({ where: { id: paste.id }, data: { stockQuantity: 0 } });
  expect(await read()).toMatchObject({
    used: [{ name: 'Paste', offer: null }],
    bought: [{ name: 'Paste', offer: null }],
  });
});

it('shows nothing of another person, and nothing without signing in', async () => {
  const paste = await createOffer(ctx, salon, 'Paste', 4200);
  const last = await visit(5);
  await use(last.id, paste.id);
  await advise(last.id, paste.marketOfferId);
  await buy(last.id, paste.id);
  const nothing = { used: [], recommended: [], bought: [], reminders: true };
  expect(await read(await clientLogin(ctx, 'other@example.com'))).toEqual(nothing);
  await ctx.http().get(path).expect(401);
  await ctx.http().get(path).set(salon.owner.auth).expect(401);

  // The advice stays with the person it was given to.
  const next = 'new@example.com';
  await ctx.prisma.customer.update({ where: { id: customerId }, data: { email: next } });
  expect(await read()).toEqual(nothing);
  expect((await read(await clientLogin(ctx, next))).recommended).toEqual([]);
});

it('leaves out a visit of a card that belongs to another organisation', async () => {
  const other = await openSalon(ctx, await signUp(ctx, 'second@example.com'), 'South');
  const foreign = await ctx.prisma.customer.create({
    data: { organizationId: other.orgId, name: 'Ewa', email, phone: '+48600700800' },
  });
  const paste = await createOffer(ctx, salon, 'Paste', 4200);
  await use((await visit(5, foreign.id)).id, paste.id);
  expect((await read()).used).toEqual([]);
});
