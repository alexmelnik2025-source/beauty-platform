import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, resetState, signUp, type TestContext } from './helpers';
import { clientLogin, createOffer, openSalon, pickupSlots, type Salon } from './market-fixture';

/** Audit 25.12.2026 of the Market orders, promo codes and the erasure of a client. */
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
  salon = await openSalon(ctx, await signUp(ctx, 'owner@example.com'), 'North');
});

const card = (email: string, name: string) =>
  ctx.prisma.customer.create({
    data: { organizationId: salon.orgId, name, email, phone: '+48600700800' },
  });
const erase = ({ id, version }: { id: string; version: number }) =>
  ctx
    .http()
    .post(`/v1/organizations/${salon.orgId}/customers/${id}/anonymize`)
    .set(salon.owner.auth)
    .send({ version })
    .expect(200);

describe('personal data of one client', () => {
  // "_" stands for any character in an SQL pattern, and is common in e-mail addresses.
  const JAN = 'jan_k@example.com';
  const LOOKALIKE = 'janxk@example.com';

  it('does not mix up the addresses jan_k@ and janxk@', async () => {
    const comb = await createOffer(ctx, salon, 'Comb', 3500);
    const pickupAt = (await pickupSlots(ctx, salon)).at(-1);
    const order = async (email: string) => {
      const auth = await clientLogin(ctx, email);
      await ctx
        .http()
        .post(`/v1/client/locations/${salon.slug}/shop/pickups`)
        .set(auth)
        .send({ locale: 'pl', pickupAt, items: [{ productId: comb.marketOfferId, quantity: 1 }] })
        .expect(201);
      const { serviceId } = await ctx.prisma.staffService.findFirstOrThrow();
      await ctx.prisma.waitlistEntry.create({
        data: {
          locationId: salon.locationId,
          serviceId,
          date: new Date('2030-01-10'),
          name: 'Client ' + email,
          email,
          phone: '+48600000002',
          tokenHash: randomUUID(),
        },
      });
      return auth;
    };
    await order(LOOKALIKE);
    const jan = await order(JAN);
    const customer = await card(JAN, 'Jan');

    const own = await ctx.http().get('/v1/client/export').set(jan).expect(200);
    expect(JSON.stringify(own.body)).not.toContain(LOOKALIKE);
    const exported = await ctx
      .http()
      .get(`/v1/organizations/${salon.orgId}/customers/${customer.id}/export`)
      .set(salon.owner.auth)
      .expect(200);
    expect(JSON.stringify(exported.body)).not.toContain(LOOKALIKE);
    expect(exported.body.orders).toHaveLength(1);

    await erase(customer);
    expect(await ctx.prisma.shopOrder.count({ where: { email: LOOKALIKE } })).toBe(1);
    expect(await ctx.prisma.shopOrderMail.count({ where: { recipient: LOOKALIKE } })).toBe(1);
    expect(await ctx.prisma.waitlistEntry.count({ where: { email: LOOKALIKE } })).toBe(1);
    expect(await ctx.prisma.shopOrder.count({ where: { email: JAN } })).toBe(0);
    expect(await ctx.prisma.waitlistEntry.count({ where: { email: JAN } })).toBe(0);
  });

  it('leaves no contact, address or typed reason anywhere in the salon’s data', async () => {
    const EMAIL = 'scan.me@example.com';
    const auth = await clientLogin(ctx, EMAIL);
    const db = ctx.prisma;
    await db.location.update({
      where: { id: salon.locationId },
      data: { shopFulfillment: ['pickup_at_salon', 'shipping'] },
    });
    const comb = await createOffer(ctx, salon, 'Comb', 3500);
    const items = [{ productId: comb.marketOfferId, quantity: 1 }];
    const pickupAt = (await pickupSlots(ctx, salon)).at(-1);
    const url = `/v1/client/locations/${salon.slug}/shop`;
    const contact = { name: 'Zdzisława Scan', phone: '+48600123987' };
    const post = (path: string, body: object, key: string = randomUUID()) =>
      ctx.http().post(path).set(auth).set('Idempotency-Key', key).send(body);
    const courier = {
      locale: 'pl',
      ...contact,
      street: 'Tajna 7',
      postalCode: '00-001',
      city: 'Warszawa',
      country: 'PL',
      items,
    };
    await post(url + '/orders', courier).expect(201);
    await post(url + '/pickups', { locale: 'pl', pickupAt, items }).expect(201);
    await ctx
      .http()
      .post(`/v1/public/locations/${salon.slug}/shop/orders/code`)
      .send({ email: EMAIL })
      .expect(202);
    const { serviceId } = await db.staffService.findFirstOrThrow();
    const start = (await pickupSlots(ctx, salon)).at(-4);
    const hold = await ctx
      .http()
      .post(`/v1/public/locations/${salon.slug}/holds`)
      .send({ serviceId, staffId: salon.staffId, start })
      .expect(201);
    const booked = await post(`/v1/client/holds/${hold.body.holdId}/confirm`, {
      ...contact,
      locale: 'pl',
      acceptTerms: true,
      holdToken: hold.body.holdToken,
    }).expect(200);
    await post(`/v1/client/appointments/${booked.body.appointment.id}/cancel`, {
      reason: 'Sekretny powód',
    }).expect(200);

    await erase(await db.customer.findFirstOrThrow({ where: { email: EMAIL } }));
    const tables = await db.$queryRaw<{ name: string }[]>`SELECT table_name AS name
      FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`;
    const found: string[] = [];
    for (const { name } of tables) {
      const rows = await db.$queryRawUnsafe<{ row: string }[]>(
        `SELECT to_jsonb(t)::text AS row FROM "${name}" t`,
      );
      for (const mark of [EMAIL, 'Scan', '600123987', 'Tajna', 'Sekretny'])
        if (rows.some((r) => r.row.includes(mark))) found.push(name + ': ' + mark);
    }
    // The client's own account in the app is theirs, not the salon's.
    expect(found.sort()).toEqual(['person: ' + EMAIL]);
  });
});

describe('locks', () => {
  it('a booking that takes over products chosen earlier and an order of the same products both succeed', async () => {
    const db = ctx.prisma;
    const EMAIL = 'anna.lock@example.com';
    const auth = await clientLogin(ctx, EMAIL);
    const offers = [
      await createOffer(ctx, salon, 'Comb', 3500),
      await createOffer(ctx, salon, 'Brush', 2300),
    ].sort((a, b) => (a.id < b.id ? -1 : 1));
    const [first, second] = offers as [(typeof offers)[0], (typeof offers)[0]];
    const { serviceId } = await db.staffService.findFirstOrThrow();
    const customer = await card(EMAIL, 'Anna');
    const past = new Date(Date.now() - 86_400_000);
    const earlier = await db.appointment.create({
      data: {
        locationId: salon.locationId,
        staffId: salon.staffId,
        serviceId,
        customerId: customer.id,
        status: 'completed',
        source: 'online',
        startAt: past,
        endAt: new Date(+past + 1_800_000),
        blockedUntil: new Date(+past + 1_800_000),
        priceGrosze: 9000,
        durationMinutes: 30,
        bufferMinutes: 0,
      },
    });
    // Chosen in the opposite order to the one every order locks products in.
    for (const [i, { id }] of [second, first].entries())
      await db.nextVisitProduct.create({
        data: { appointmentId: earlier.id, productId: id, createdAt: new Date(+past + i * 1000) },
      });
    const start = (await pickupSlots(ctx, salon)).at(-4);
    const hold = await ctx
      .http()
      .post(`/v1/public/locations/${salon.slug}/holds`)
      .send({ serviceId, staffId: salon.staffId, start })
      .expect(201);
    const lockOne = (tx: { $queryRaw: typeof db.$queryRaw }, id: string) =>
      tx.$queryRaw`SELECT id FROM product WHERE id = ${id}::uuid FOR UPDATE`;
    let booking!: Promise<{ status: number }>;
    // What an order does: the products one after another, by id.
    await db.$transaction(
      async (tx) => {
        await lockOne(tx, first.id);
        booking = ctx
          .http()
          .post(`/v1/client/holds/${hold.body.holdId}/confirm`)
          .set(auth)
          .send({
            name: 'Anna',
            phone: '+48600700800',
            locale: 'pl',
            acceptTerms: true,
            holdToken: hold.body.holdToken,
          })
          .then((r) => r);
        await expect
          .poll(
            async () =>
              (
                await db.$queryRaw<unknown[]>`SELECT 1 FROM pg_stat_activity
                  WHERE datname = current_database() AND wait_event_type = 'Lock'`
              ).length,
            { timeout: 4000 },
          )
          .toBe(1);
        await lockOne(tx, second.id);
      },
      { timeout: 15_000 },
    );
    expect((await booking).status).toBe(200);
    expect(await db.productReservation.count({ where: { status: 'reserved' } })).toBe(2);
  });

  it('an order that waits long for another order of the same product is still placed', async () => {
    const auth = await clientLogin(ctx, 'anna.wait@example.com');
    const comb = await createOffer(ctx, salon, 'Comb', 3500);
    const BASKET = '/v1/client/market/basket';
    const pickupAt = (await pickupSlots(ctx, salon)).at(-1);
    await ctx
      .http()
      .put(`${BASKET}/items/${comb.marketOfferId}`)
      .set(auth)
      .send({ quantity: 1, revision: 0 })
      .expect(200);
    const { body } = await ctx
      .http()
      .put(`${BASKET}/pickups/${salon.slug}`)
      .set(auth)
      .send({ revision: 1, pickupAt })
      .expect(200);
    const { version } = body.calculation;
    await ctx.http().post(`${BASKET}/confirm`).set(auth).send({ version }).expect(200);
    let placed!: Promise<{ status: number }>;
    // Several full baskets of the same cosmetics in a row, longer than Prisma's default 5 s.
    await ctx.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM product WHERE id = ${comb.id}::uuid FOR UPDATE`;
        placed = ctx
          .http()
          .post('/v1/client/market/orders')
          .set(auth)
          .set('Idempotency-Key', randomUUID())
          .send({ version })
          .then((r) => r);
        await new Promise((resolve) => setTimeout(resolve, 5500));
      },
      { timeout: 10_000 },
    );
    expect((await placed).status).toBe(201);
    expect(await ctx.prisma.shopOrder.count()).toBe(1);
  }, 20_000);
});
