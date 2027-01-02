import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ClientExportResponse } from '../src/client/client-export.responses';
import { registeredResponseSchema } from '../src/common/openapi';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  LOCATION,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/** "Download my data" in the client app (task 40): GDPR access and portability. */

const TZ = 'Europe/Warsaw';
const ANNA = 'anna.export@example.com';
const BOB = 'bob.export@example.com';
const SECRET = 'Secret staff note about the client';

interface Salon {
  owner: SignedInUser;
  orgId: string;
  locationId: string;
  base: string;
  serviceId: string;
  staffId: string;
}

let ctx: TestContext;
let hour = 9;

function expectShape(name: string, body: unknown): void {
  const result = registeredResponseSchema(name).safeParse(body);
  expect(result.error?.issues ?? [], `response does not match ${name}`).toEqual([]);
}

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  hour = 9;
});

async function setupSalon(ownerEmail: string, name: string): Promise<Salon> {
  const owner = await signUp(ctx, ownerEmail);
  const { orgId, locationId } = await createOrgWithLocation(ctx, owner, name);
  return setupLocation(owner, orgId, locationId);
}

async function setupLocation(
  owner: SignedInUser,
  orgId: string,
  locationId: string,
): Promise<Salon> {
  const base = `/v1/organizations/${orgId}/locations/${locationId}`;
  const service = await ctx
    .http()
    .post(`${base}/services`)
    .set(owner.auth)
    .send({ name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 8000 })
    .expect(201);
  const staff = await ctx
    .http()
    .post(`${base}/staff`)
    .set(owner.auth)
    .send({ displayName: 'Kasia', serviceIds: [service.body.id] })
    .expect(201);
  return { owner, orgId, locationId, base, serviceId: service.body.id, staffId: staff.body.id };
}

/** A visit booked by the salon (in two days); returns the visit and the client card. */
async function book(salon: Salon, email: string, name: string) {
  const day = addDays(localToday(Date.now(), TZ), 2);
  const start = new Date(zonedToInstant(day, hour++ * 60, TZ));
  const res = await ctx
    .http()
    .post(`${salon.base}/appointments`)
    .set(salon.owner.auth)
    .send({
      serviceId: salon.serviceId,
      staffId: salon.staffId,
      start: start.toISOString(),
      allowOutsideHours: true,
      customer: { name, phone: '+48600100200', email },
      note: 'Visit note for the team',
    })
    .expect(201);
  return {
    id: res.body.id as string,
    version: res.body.version as number,
    customerId: res.body.customer.id as string,
  };
}

function lastCode(email: string): string {
  const match = ctx.mail.lastTo(email)?.text.match(/\b(\d{6})\b/);
  if (!match?.[1]) throw new Error(`no code sent to ${email}`);
  return match[1];
}

async function signIn(email: string): Promise<{ Authorization: string }> {
  await ctx.http().post('/v1/client/auth/code').send({ email, locale: 'pl' }).expect(202);
  const res = await ctx
    .http()
    .post('/v1/client/auth/verify')
    .send({ email, code: lastCode(email), clientType: 'mobile' })
    .expect(200);
  return { Authorization: `Bearer ${res.body.token}` };
}

async function myData(email: string): Promise<ClientExportResponse> {
  const auth = await signIn(email);
  const res = await ctx.http().get('/v1/client/export').set(auth).expect(200);
  expectShape('ClientDataExport', res.body);
  // Task 616: a file, never cached (as the salon's export).
  expect(res.headers['content-disposition']).toBe('attachment; filename="my-data.json"');
  expect(res.headers['cache-control']).toBe('private, no-store');
  return res.body as ClientExportResponse;
}

describe('GET /v1/client/export', () => {
  it('needs the client sign-in', async () => {
    await ctx.http().get('/v1/client/export').expect(401);
    const salon = await setupSalon('owner.export@example.com', 'Gestalt');
    // A salon account is not a client session.
    await ctx.http().get('/v1/client/export').set(salon.owner.auth).expect(401);
  });

  it('limits repeated exports per person across sessions and says when to retry', async () => {
    const sessions = [await signIn(ANNA), await signIn(ANNA)];
    const statuses: number[] = [];
    for (let i = 0; i < 20; i++) {
      const res = await ctx
        .http()
        .get('/v1/client/export')
        .set(sessions[i % 2]!);
      statuses.push(res.status);
      if (res.status === 429) {
        expect(res.body.error).toMatchObject({
          code: 'RATE_LIMITED',
          message: expect.stringMatching(/try again in [1-9]\d* seconds/i),
        });
      }
    }
    expect(statuses).toEqual([...Array(5).fill(200), ...Array(15).fill(429)]);
    await myData(BOB);
  });

  it('exports only the card’s own purchases, used products and signed photos in both files', async () => {
    const salon = await setupSalon('owner@example.com', 'Studio');
    const { locationId, owner, orgId } = salon;
    const anna = await book(salon, ANNA, 'Anna');
    const bob = await book(salon, BOB, 'Bob');
    const card = `/v1/organizations/${orgId}/customers/${anna.customerId}`;
    const sale = {
      locationId,
      quantity: 2,
      unitPriceGrosze: 2501,
      unitCostGrosze: 101,
      country: 'PL',
      marketSource: 'location' as const,
      currency: 'PLN',
    };
    const bytes = Buffer.from([1, 2, 3]);
    const photo = { locationId, contentType: 'image/png', data: bytes, sizeBytes: bytes.length };
    const product = await ctx.prisma.product.create({
      data: { locationId, name: 'Maska', priceGrosze: 1999, variantLabel: '100 ml' },
    });
    for (const [visit, name] of [
      [anna, 'Olej'],
      [bob, 'Foreign product'],
    ] as const) {
      await ctx.prisma.appointment.update({
        where: { id: visit.id },
        data: {
          status: 'completed',
          usedProducts: { create: { productId: product.id } },
          productSales: { create: { ...sale, name } },
          wishPhotos: { create: photo },
        },
      });
      await ctx.prisma.counterSale.create({
        data: {
          locationId,
          customerId: visit.customerId,
          createdByUserId: owner.userId,
          paymentMethod: 'cash',
          lines: { create: { ...sale, name: name + ' mini' } },
        },
      });
    }
    const foreign = await ctx.prisma.visitPhoto.findFirstOrThrow({
      where: { appointmentId: bob.id },
    });
    const own = await ctx.prisma.visitPhoto.findFirstOrThrow({ where: { appointmentId: anna.id } });
    const auth = await signIn(ANNA);
    const mine = async () =>
      (await ctx.http().get('/v1/client/export').set(auth).expect(200)).body.salons;
    const download = () =>
      ctx
        .http()
        .get(card + '/export')
        .set(owner.auth);
    const file = await download().expect(200);
    expectShape('CustomerExport', file.body);
    const links: string[] = [];
    for (const data of [(await mine())[0], file.body]) {
      const line = {
        quantity: 2,
        unitPriceGrosze: 2501,
        currency: 'PLN',
        soldAt: expect.any(String),
      };
      expect(data.counterSales).toEqual([
        { salon: 'Studio Centrum', products: [{ ...line, name: 'Olej mini' }] },
      ]);
      expect(data.visits).toHaveLength(1);
      const visit = data.visits[0];
      expect(visit.purchasedProducts).toEqual([{ ...line, name: 'Olej' }]);
      expect(visit.usedProducts).toEqual([{ name: 'Maska', variantLabel: '100 ml' }]);
      expect(visit.wishPhotos).toEqual([
        {
          id: own.id,
          url: expect.any(String),
          createdAt: expect.any(String),
          contentType: 'image/png',
          sizeBytes: 3,
        },
      ]);
      const text = JSON.stringify(data);
      for (const secret of [
        foreign.id,
        'Foreign product',
        'unitCostGrosze',
        'Visit note for the team',
        'createdByUserId',
      ]) {
        expect(text).not.toContain(secret);
      }
      const url = new URL(visit.wishPhotos[0].url);
      expect(Number(url.searchParams.get('exp'))).toBeLessThanOrEqual(
        Math.floor(Date.now() / 1000) + 3600,
      );
      const path = url.pathname + url.search;
      links.push(path);
      expect((await ctx.http().get(path).expect(200)).body).toEqual(bytes);
      await ctx.http().get(url.pathname).expect(404);
      await ctx.http().get(path.replace(own.id, foreign.id)).expect(404);
    }
    await ctx
      .http()
      .post(card + '/anonymize')
      .set(owner.auth)
      .send({ version: 1 })
      .expect(200);
    await download().expect(409);
    expect(await mine()).toEqual([]);
    for (const path of links) await ctx.http().get(path).expect(404);
    expect((await myData(BOB)).salons[0]?.visits[0]?.wishPhotos[0]?.id).toBe(foreign.id);
  });

  it('never signs cancelled or expired photos even before the cleanup job runs', async () => {
    const salon = await setupSalon('owner@example.com', 'Studio');
    for (const status of ['completed', 'cancelled'] as const) {
      const visit = await book(salon, ANNA, 'Anna');
      const endAt = new Date(Date.now() - 91 * 86400000);
      await ctx.prisma.appointment.update({
        where: { id: visit.id },
        data: {
          status,
          ...(status === 'completed' && {
            startAt: new Date(+endAt - 1800000),
            endAt,
            blockedUntil: endAt,
          }),
          wishPhotos: {
            create: {
              locationId: salon.locationId,
              contentType: 'image/png',
              sizeBytes: 1,
              data: Buffer.from([1]),
            },
          },
        },
      });
    }
    expect(await ctx.prisma.visitPhoto.count()).toBe(2);
    expect((await myData(ANNA)).salons[0]?.visits.map((v) => v.wishPhotos)).toEqual([[], []]);
  });

  it('exports local visits from three locations, keeping each company’s records separate', async () => {
    const a = await setupSalon('owner.a@example.com', 'First');
    const branch = await ctx
      .http()
      .post(`/v1/organizations/${a.orgId}/locations`)
      .set(a.owner.auth)
      .send({ ...LOCATION, name: 'West', timezone: 'Europe/London' })
      .expect(201);
    const west = await setupLocation(a.owner, a.orgId, branch.body.id);
    const b = await setupSalon('owner.b@example.com', 'Second');
    const startAt = new Date('2025-01-15T23:30:00Z');
    const endAt = new Date('2025-01-16T00:00:00Z');
    const cards = new Map<string, string>();
    for (const salon of [a, west, b]) {
      const { id, customerId } = await book(salon, ANNA, 'Anna');
      cards.set(salon.orgId, customerId);
      const { locationId, staffId } = salon;
      await ctx.prisma.appointment.update({
        where: { id },
        data: {
          startAt,
          endAt,
          blockedUntil: endAt,
          status: 'completed',
          review: { create: { locationId, staffId, rating: 5, text: locationId } },
        },
      });
      await ctx.prisma.consentRecord.create({
        data: { customerId, type: 'booking_terms', version: locationId, granted: true },
      });
      await ctx.prisma.shopOrder.createMany({
        data: [ANNA, BOB].map((email) => ({
          locationId,
          email,
          name: email,
          phone: '+48600100200',
          pickupAt: startAt,
          tokenHash: locationId + email,
          currency: 'PLN',
          locale: 'pl' as const,
          shippingGrosze: 0,
          totalGrosze: 1000,
        })),
      });
    }
    for (const [organizationId, customerId] of cards) {
      await ctx.prisma.loyaltyProgram.create({
        data: { organizationId, accounts: { create: { customerId, balance: 500 } } },
      });
    }
    const customerId = cards.get(b.orgId)!;
    const url = `/v1/organizations/${b.orgId}/customers/${customerId}`;
    const before = await ctx.prisma.customer.findUniqueOrThrow({ where: { id: customerId } });
    await ctx.http().get(`${url}/export`).set(a.owner.auth).expect(404);
    await ctx
      .http()
      .post(`${url}/anonymize`)
      .set(a.owner.auth)
      .send({ version: before.version })
      .expect(404);
    expect(await ctx.prisma.customer.findUnique({ where: { id: customerId } })).toEqual(before);

    const data = await myData(ANNA);
    expect(data.salons).toHaveLength(2);
    expect(data.orders.map((o) => o.salon).sort()).toEqual([
      'First Centrum',
      'Second Centrum',
      'West',
    ]);
    expect(JSON.stringify(data)).not.toContain(BOB);
    for (const salon of data.salons) {
      const locations =
        salon.company === 'First' ? [a.locationId, west.locationId] : [b.locationId];
      expect(salon.consents.map((c) => c.version).sort()).toEqual(locations.sort());
      expect(salon.loyalty).toMatchObject([{ balance: 5 }]);
      expect(salon.visits.map((v) => v.review?.text).sort()).toEqual(locations);
      for (const visit of salon.visits) {
        expect
          .soft(visit)
          .toMatchObject(
            visit.salon === 'West'
              ? { date: '2025-01-15', time: '23:30', timezone: 'Europe/London' }
              : { date: '2025-01-16', time: '00:30', timezone: TZ },
          );
      }
    }
    await ctx
      .http()
      .post(`${url}/anonymize`)
      .set(b.owner.auth)
      .send({ version: before.version })
      .expect(200);
    const after = await myData(ANNA);
    expect(after.salons.map((s) => s.company)).toEqual(['First']);
    expect(after.salons[0]?.visits).toHaveLength(2);
    expect(after.orders.map((o) => o.salon).sort()).toEqual(['First Centrum', 'West']);
    expect(JSON.stringify(after)).not.toContain(b.locationId);
  });

  it('gives the card, visits and loyalty in every salon, without staff notes or other clients', async () => {
    const a = await setupSalon('owner.a@example.com', 'Gestalt Barbershop');
    const b = await setupSalon('owner.b@example.com', 'Berber Moda');
    const first = await book(a, ANNA, 'Anna Kowalska');
    await book(a, BOB, 'Bob Nowak');
    await book(b, ANNA, 'Anna K.');

    // The salon's own note and tags stay with the salon.
    const card = await ctx
      .http()
      .get(`/v1/organizations/${a.orgId}/customers/${first.customerId}`)
      .set(a.owner.auth)
      .expect(200);
    await ctx
      .http()
      .patch(`/v1/organizations/${a.orgId}/customers/${first.customerId}`)
      .set(a.owner.auth)
      .send({ version: card.body.version, note: SECRET, tags: ['secret-tag'] })
      .expect(200);

    // Loyalty in salon A: a manual correction with a reason only the team sees.
    const program = await ctx
      .http()
      .get(`/v1/organizations/${a.orgId}/loyalty/program`)
      .set(a.owner.auth);
    await ctx
      .http()
      .put(`/v1/organizations/${a.orgId}/loyalty/program`)
      .set(a.owner.auth)
      .send({
        version: program.body.version,
        enabled: true,
        mode: 'points',
        stampsPerVisit: 1,
        pointsPerUnit: 10,
        spendUnitGrosze: 10_000,
        minSpendGrosze: 0,
        pointsValidityDays: null,
        maxDiscountPercent: 100,
        allowStacking: false,
        marketplaceEnabled: false,
      })
      .expect(200);
    await ctx
      .http()
      .post(`/v1/organizations/${a.orgId}/loyalty/accounts/${first.customerId}/adjustments`)
      .set(a.owner.auth)
      .send({ points: 25, reason: SECRET })
      .expect(201);

    // Salon B cancels Anna's visit with a reason the client reads anyway.
    const [bVisit] = (
      await ctx
        .http()
        .get(`${b.base}/calendar`)
        .query({
          from: localToday(Date.now(), TZ),
          to: addDays(localToday(Date.now(), TZ), 3),
        })
        .set(b.owner.auth)
        .expect(200)
    ).body.appointments as { id: string }[];
    const bDetail = await ctx.http().get(`${b.base}/appointments/${bVisit!.id}`).set(b.owner.auth);
    await ctx
      .http()
      .post(`${b.base}/appointments/${bVisit!.id}/cancel`)
      .set(b.owner.auth)
      .send({ version: bDetail.body.version, reason: 'Kasia jest chora' })
      .expect(200);

    const data = await myData(ANNA);
    expect(data.person.email).toBe(ANNA);
    expect(data.salons.map((s) => s.salon).sort()).toEqual([
      'Berber Moda Centrum',
      'Gestalt Barbershop Centrum',
    ]);

    const inA = data.salons.find((s) => s.salon === 'Gestalt Barbershop Centrum')!;
    expect(inA.client).toMatchObject({ name: 'Anna Kowalska', phone: '+48600100200', email: ANNA });
    expect(inA.visits).toHaveLength(1);
    expect(inA.visits[0]).toMatchObject({
      id: first.id,
      service: 'Strzyżenie',
      staff: 'Kasia',
      status: 'confirmed',
      source: 'manual',
      priceGrosze: 8000,
      currency: 'PLN',
      paid: false,
      cancelledBy: null,
    });
    expect(inA.visits[0]!.time).toBe('09:00');
    expect(inA.loyalty).toHaveLength(1);
    expect(inA.loyalty[0]).toMatchObject({ balance: 25, coupons: [] });
    expect(inA.loyalty[0]!.history).toEqual([
      expect.objectContaining({ type: 'adjust', points: 25, balanceAfter: 25 }),
    ]);

    const inB = data.salons.find((s) => s.salon === 'Berber Moda Centrum')!;
    expect(inB.client?.name).toBe('Anna K.');
    expect(inB.visits[0]).toMatchObject({
      status: 'cancelled',
      cancelledBy: 'salon',
      cancelReason: 'Kasia jest chora',
    });
    expect(inB.loyalty).toEqual([]);

    // Nothing the team keeps for itself, nothing about Bob.
    const text = JSON.stringify(data);
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain('secret-tag');
    expect(text).not.toContain('Visit note for the team');
    expect(text).not.toContain('Bob');
    expect(text).not.toContain(BOB);
  });

  it.each([
    { grosze: 2500, zloty: 25 },
    { grosze: 5, zloty: 0.05 },
  ])('exports $grosze grosze as $zloty zł in the account and ledger', async ({ grosze, zloty }) => {
    const owner = await signUp(ctx, 'owner.export@example.com');
    const { orgId } = await createOrgWithLocation(ctx, owner, 'Gestalt');
    const customer = await ctx.prisma.customer.create({
      data: { organizationId: orgId, name: 'Anna', phone: '+48600100200', email: ANNA },
    });
    await ctx.prisma.loyaltyProgram.create({
      data: {
        organizationId: orgId,
        accounts: {
          create: {
            customerId: customer.id,
            balance: grosze,
            lifetimeEarned: grosze,
            transactions: {
              create: {
                type: 'earn',
                points: grosze,
                balanceAfter: grosze,
                dedupeKey: 'export-earn',
              },
            },
          },
        },
      },
    });

    const data = await myData(ANNA);
    expect(data.salons[0]?.loyalty).toMatchObject([
      { balance: zloty, lifetimeEarned: zloty, history: [{ points: zloty, balanceAfter: zloty }] },
    ]);
  });

  it('includes the full history beyond 2,000 entries per collection', async () => {
    const salon = await setupSalon('owner.export@example.com', 'Gestalt');
    const { customerId } = await book(salon, ANNA, 'Anna');
    const { locationId } = await ctx.prisma.staffMember.findUniqueOrThrow({
      where: { id: salon.staffId },
    });
    const { id: programId } = await ctx.prisma.loyaltyProgram.create({
      data: { organizationId: salon.orgId },
    });
    const { id: accountId } = await ctx.prisma.loyaltyAccount.create({
      data: { customerId, programId, balance: 2001, lifetimeEarned: 2001 },
    });
    const days = Array.from({ length: 2001 }, (_, i) => new Date(Date.UTC(2018, 0, i + 1, 12)));
    await ctx.prisma.loyaltyTransaction.createMany({
      data: days.map((createdAt, i) => ({
        accountId,
        type: 'earn' as const,
        points: 1,
        balanceAfter: i + 1,
        dedupeKey: 'earn-' + i,
        createdAt,
      })),
    });
    await ctx.prisma.waitlistEntry.createMany({
      data: days.map((date, i) => ({
        locationId,
        serviceId: salon.serviceId,
        date,
        name: 'Anna',
        email: ANNA,
        status: 'cancelled' as const,
        tokenHash: String(i).padStart(64, '0'),
        createdAt: date,
      })),
    });
    await ctx.prisma.appointment.createMany({
      data: Array.from({ length: 2999 }, (_, i) => {
        const startAt = new Date(Date.UTC(2015, 0, i + 1, 12));
        const endAt = new Date(startAt.getTime() + 30 * 60000);
        return {
          locationId,
          serviceId: salon.serviceId,
          staffId: salon.staffId,
          customerId,
          startAt,
          endAt,
          blockedUntil: endAt,
          status: 'completed' as const,
          source: 'manual' as const,
          priceGrosze: 8000,
          durationMinutes: 30,
          bufferMinutes: 0,
        };
      }),
    });
    const { salons } = await myData(ANNA);
    expect.soft(salons[0]?.loyalty[0]?.history).toHaveLength(2001);
    expect.soft(salons[0]?.visits).toHaveLength(3000);
    expect(salons[0]?.waitlist).toHaveLength(2001);
  });

  it('is empty for a person no salon knows yet', async () => {
    const data = await myData('new.person@example.com');
    expect(data.salons).toEqual([]);
    expect(data.favorites).toEqual([]);
    expect(data.sessions).toHaveLength(1);
    expect(data.sessions[0]).toMatchObject({ clientType: 'mobile' });
    expect(data.person.email).toBe('new.person@example.com');
  });

  it('task 617: wishes, the review, products put aside, the waiting list, favorites and sessions', async () => {
    const a = await setupSalon('owner.a@example.com', 'Gestalt Barbershop');
    const c = await setupSalon('owner.c@example.com', 'Cuts Only');
    const first = await book(a, ANNA, 'Anna Kowalska');
    await book(a, BOB, 'Bob Nowak');
    await ctx.prisma.customer.update({
      where: { id: first.customerId },
      data: { wishMood: 'quiet', wishDrink: 'tea', wishNote: 'Bez rozmów o pogodzie' },
    });
    const aLocation = await ctx.prisma.location.findFirstOrThrow({
      where: { organizationId: a.orgId },
    });
    await ctx.prisma.appointment.update({
      where: { id: first.id },
      data: {
        wishMood: 'chat',
        wishNote: 'Krótko po bokach',
        startAt: new Date(Date.now() - 3 * 60 * 60_000),
        endAt: new Date(Date.now() - 2 * 60 * 60_000),
        blockedUntil: new Date(Date.now() - 2 * 60 * 60_000),
        status: 'completed',
        review: {
          create: {
            locationId: aLocation.id,
            staffId: a.staffId,
            rating: 5,
            text: 'Super!',
            reply: 'Dziękujemy',
            repliedAt: new Date(),
          },
        },
        productReservations: {
          create: {
            locationId: aLocation.id,
            name: 'Pomada',
            quantity: 2,
            unitPriceGrosze: 5900,
          },
        },
      },
    });
    // Waiting in salon A (where Anna has a card) and in salon C (where she has none yet);
    // Bob waits too.
    const cLocation = await ctx.prisma.location.findFirstOrThrow({
      where: { organizationId: c.orgId },
    });
    const wait = (locationId: string, serviceId: string, email: string, name: string) =>
      ctx.prisma.waitlistEntry.create({
        data: {
          locationId,
          serviceId,
          date: new Date('2030-03-03'),
          name,
          email,
          phone: '+48600100200',
          tokenHash: Math.random().toString(16).slice(2).padEnd(64, 'b'),
        },
      });
    await wait(aLocation.id, a.serviceId, ANNA.toUpperCase(), 'Anna');
    await wait(cLocation.id, c.serviceId, ANNA, 'Ania');
    await wait(aLocation.id, a.serviceId, BOB, 'Bob');
    // Signing in creates the person; then a favorite salon.
    await signIn(ANNA);
    await ctx.prisma.clientFavorite.create({
      data: {
        personId: (await ctx.prisma.person.findFirstOrThrow({ where: { email: ANNA } })).id,
        locationId: cLocation.id,
      },
    });

    const data = await myData(ANNA);
    const inA = data.salons.find((s) => s.salon === 'Gestalt Barbershop Centrum')!;
    expect(inA.client?.wishes).toEqual({
      mood: 'quiet',
      drink: 'tea',
      note: 'Bez rozmów o pogodzie',
    });
    expect(inA.visits[0]).toMatchObject({
      wishes: { mood: 'chat', drink: null, note: 'Krótko po bokach' },
      review: { rating: 5, text: 'Super!', reply: 'Dziękujemy' },
      products: [{ name: 'Pomada', quantity: 2, unitPriceGrosze: 5900, status: 'reserved' }],
    });
    expect(inA.waitlist).toEqual([
      expect.objectContaining({
        date: '2030-03-03',
        service: 'Strzyżenie',
        staff: null,
        name: 'Anna',
      }),
    ]);
    const inC = data.salons.find((s) => s.salon === 'Cuts Only Centrum')!;
    expect(inC.client).toBeNull();
    expect(inC.company).toBe('Cuts Only');
    expect(inC.visits).toEqual([]);
    expect(inC.waitlist.map((w) => w.name)).toEqual(['Ania']);
    expect(data.favorites).toEqual([expect.objectContaining({ salon: 'Cuts Only Centrum' })]);
    expect(data.sessions).toHaveLength(2);
    const text = JSON.stringify(data);
    expect(text).not.toContain('Bob');
    expect(text).not.toContain('tokenHash');
  });
});
