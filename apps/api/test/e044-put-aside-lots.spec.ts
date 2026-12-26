import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { pickupTimes } from '../src/shop/pickup-times';
import { at, CLIENT, dayAhead, setUpSalon, type Salon } from './audit-notif-helpers';
import {
  createOrgWithLocation,
  createTestApp,
  resetState,
  signUp,
  type TestContext,
} from './helpers';
import { clientLogin } from './market-fixture';

let ctx: TestContext;
let salon: Salon;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  salon = await setUpSalon(ctx);
});

async function product(stockQuantity: number) {
  const { body } = await ctx
    .http()
    .post(salon.base + '/products')
    .set(salon.owner.auth)
    .send({ name: 'Wax', priceGrosze: 2500, stockQuantity, inSalonShop: true })
    .expect(201);
  return body.id as string;
}

async function booking(hour: number, auth: { Authorization: string }) {
  const { body } = await ctx
    .http()
    .post('/v1/public/locations/' + salon.slug + '/holds')
    .send({ serviceId: salon.serviceId, staffId: salon.staffId, start: at(dayAhead(3), hour) })
    .expect(201);
  return (products: { productId: string; quantity: number }[]) =>
    ctx
      .http()
      .post('/v1/client/holds/' + body.holdId + '/confirm')
      .set(auth)
      .send({ ...CLIENT, holdToken: body.holdToken, products });
}

it('holds one last piece across concurrent bookings even with uppercase product IDs', async () => {
  const productId = await product(1);
  const auth = await clientLogin(ctx, CLIENT.email);
  const first = await booking(10, auth);
  const second = await booking(12, auth);
  const items = [{ productId: productId.toUpperCase(), quantity: 1 }];
  const responses = await Promise.all([first(items).expect(200), second(items).expect(200)]);
  expect(responses.map((r) => r.body.products[0].status).sort()).toEqual([
    'out_of_stock',
    'reserved',
  ]);
  expect(await ctx.prisma.productReservation.count({ where: { productId } })).toBe(1);
});

it('rejects duplicate spellings and invalid quantities without consuming the hold', async () => {
  const productId = await product(100_000);
  const auth = await clientLogin(ctx, CLIENT.email);
  const confirm = await booking(10, auth);
  for (const quantity of [0, 100_000]) await confirm([{ productId, quantity }]).expect(400);
  const item = { productId, quantity: 1 };
  const duplicate = await confirm([item, { ...item, productId: productId.toUpperCase() }]).expect(
    400,
  );
  expect(duplicate.body.error.code).toBe('VALIDATION_ERROR');
  expect(await ctx.prisma.productReservation.count()).toBe(0);
  await confirm([item]).expect(200);
});

it('moves one reservation after rescheduling, cancelling and immediately rebooking', async () => {
  const productId = await product(1);
  const auth = await clientLogin(ctx, CLIENT.email);
  const items = [{ productId, quantity: 1 }];
  const book = await booking(10, auth);
  const original = (await book(items).expect(200)).body;
  const path = '/v1/public/appointments/' + original.manageToken;
  await ctx
    .http()
    .post(path + '/reschedule')
    .send({ start: at(dayAhead(3), 11) })
    .expect(200);
  await ctx
    .http()
    .post(path + '/cancel')
    .send({})
    .expect(200);
  const rebook = await booking(12, auth);
  const next = (await rebook(items).expect(200)).body;
  const other = await createOrgWithLocation(ctx, await signUp(ctx, 'other@example.org'), 'Other');
  const foreign = await ctx.prisma.product.create({
    data: {
      locationId: other.locationId,
      name: 'Oil',
      priceGrosze: 1000,
      stockQuantity: 1,
      inSalonShop: true,
    },
  });
  await ctx
    .http()
    .post('/v1/public/appointments/' + next.manageToken + '/products')
    .send({ productId: foreign.id, quantity: 1 })
    .expect(404);
  expect(await ctx.prisma.product.findUniqueOrThrow({ where: { id: foreign.id } })).toEqual(
    foreign,
  );
  const reservations = await ctx.prisma.productReservation.findMany();
  expect(reservations).toHaveLength(2);
  expect(reservations).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        appointmentId: original.appointment.id,
        productId,
        status: 'cancelled',
      }),
      expect.objectContaining({
        appointmentId: next.appointment.id,
        productId,
        status: 'reserved',
        quantity: 1,
      }),
    ]),
  );
});

async function specialHours(date: string, startMinute: number, endMinute: number) {
  const location = await ctx.prisma.location.update({
    where: { id: salon.locationId },
    data: { shopFulfillment: ['pickup_at_salon'] },
  });
  await ctx.prisma.workingHoursOverride.createMany({
    data: [salon.staffId, salon.otherStaffId].map((staffId) => ({
      staffId,
      date: new Date(date),
      startMinute,
      endMinute,
    })),
  });
  return location;
}

it('never offers or accepts pickup during a closure spanning the autumn clock change', async () => {
  const date = '2027-10-31';
  const location = await specialHours(date, 120, 195);
  // From the first 02:15 to the second 02:45 in Warsaw.
  await ctx.prisma.timeBlock.create({
    data: {
      locationId: salon.locationId,
      startAt: '2027-10-31T00:15:00Z',
      endAt: '2027-10-31T01:45:00Z',
    },
  });
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2027-10-30T22:00:00Z'));
  try {
    const {
      body: { days },
    } = await ctx
      .http()
      .get('/v1/public/locations/' + salon.slug + '/shop/pickups')
      .expect(200);
    expect(days[0]).toEqual({
      date,
      slots: [
        { time: '02:00', pickupAt: '2027-10-31T00:00:00.000Z' },
        { time: '02:45', pickupAt: '2027-10-31T01:45:00.000Z' },
        { time: '03:00', pickupAt: '2027-10-31T02:00:00.000Z' },
      ],
    });
    await expect(
      pickupTimes(ctx.prisma, location, new Date('2027-10-31T00:45:00Z')),
    ).rejects.toMatchObject({ code: 'INVALID_PICKUP_TIME' });
    await pickupTimes(ctx.prisma, location, new Date('2027-10-31T01:45:00Z'));
  } finally {
    clock.mockRestore();
  }
});

it('skips the missing Warsaw hour and respects the last hour of a special shift', async () => {
  const date = '2027-03-28';
  const location = await specialHours(date, 90, 240);
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2027-03-27T23:00:00Z'));
  try {
    const { days, timezone } = await pickupTimes(ctx.prisma, location);
    expect(timezone).toBe('Europe/Warsaw');
    expect(days[0]?.slots.map((s) => s.time)).toEqual([
      '01:30',
      '01:45',
      '03:00',
      '03:15',
      '03:30',
      '03:45',
    ]);
    clock.mockReturnValue(Date.parse('2027-03-28T01:00:00Z'));
    const arrival = new Date('2027-03-27T21:30:00-04:00');
    expect((await pickupTimes(ctx.prisma, location, arrival)).days[0]?.slots).toEqual([
      { time: '03:30', pickupAt: arrival.toISOString() },
      { time: '03:45', pickupAt: '2027-03-28T01:45:00.000Z' },
    ]);
  } finally {
    clock.mockRestore();
  }
});
