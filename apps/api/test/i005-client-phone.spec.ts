import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createCustomerSchema } from '../src/booking/booking.schemas';
import { acceptWaitlistOfferSchema } from '../src/waitlist/waitlist.schemas';
import {
  at,
  bookInSalon,
  bookOnline,
  CLIENT,
  dayAhead,
  setUpSalon,
  type Salon,
} from './audit-notif-helpers';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  resetState,
  signUp,
  type TestContext,
} from './helpers';

const canonical = '+48600100200';
const formats = [
  '600100200',
  canonical,
  '0048600100200',
  '48600100200',
  '(600) 100-200',
  '48 (600) 100 200',
];

it.each([
  ['48 123 45 67', '+48481234567'],
  ['+380 (50) 123-45-67', '+380501234567'],
  ['00 39 (06) 1234 5678', '+390612345678'],
  ['0044 (0)20 7946 0123', '+442079460123'],
  ['+49 600 100 200', '+49600100200'],
])('preserves the calling code and national digits of %s', (phone, expected) => {
  expect(createCustomerSchema.parse({ name: CLIENT.name, phone }).phone).toBe(expected);
  expect(acceptWaitlistOfferSchema.parse({ phone }).phone).toBe(expected);
});

it.each(['4860010020', '486001002000', '00 048 600 100 200', '600ABC200', '000000000'])(
  'does not guess a calling code for %s',
  (phone) => {
    expect(createCustomerSchema.safeParse({ name: CLIENT.name, phone }).success).toBe(false);
  },
);

describe('client phones in one salon', () => {
  let ctx: TestContext;
  let salon: Salon;
  let customers: string;

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => {
    await ctx.app.close();
  });
  beforeEach(async () => {
    await resetState(ctx);
    salon = await setUpSalon(ctx);
    customers = `/v1/organizations/${salon.orgId}/customers`;
  });

  const add = (phone: string, extra: object = {}) =>
    ctx
      .http()
      .post(customers)
      .set(salon.owner.auth)
      .send({ name: CLIENT.name, phone, ...extra });
  const search = async (search: string) =>
    (await ctx.http().get(customers).set(salon.owner.auth).query({ search }).expect(200)).body;

  it('returns one card and its id for concurrent adds in all formats', async () => {
    const results = await Promise.all(formats.map((phone) => add(phone)));
    const created = results.filter((r) => r.status === 201);
    expect(created).toHaveLength(1);
    const { id, phone } = created[0]!.body;
    expect(phone).toBe(canonical);
    for (const result of results.filter((r) => r.status !== 201)) {
      expect(result.status).toBe(409);
      expectError(result.body, 'CUSTOMER_PHONE_EXISTS');
      expect(result.body.error.details).toEqual([{ path: 'customerId', message: id }]);
    }
    expect(await ctx.prisma.customer.count()).toBe(1);
  });

  it('finds the same client by every full number and still accepts partial searches', async () => {
    const { body } = await add(canonical).expect(201);
    await add('+49600100200', { name: 'Jan' }).expect(201);
    for (const input of formats) {
      expect(await search(input)).toEqual([expect.objectContaining({ id: body.id })]);
    }
    expect(await search('100-20')).toHaveLength(2);
    expect(await search('00100')).toHaveLength(2);
    expect(await search('00 49 (600) 100-200')).toMatchObject([{ name: 'Jan' }]);
  });

  it('shares a card across online and salon visits and a waitlist entry without changing its number', async () => {
    const date = dayAhead(3);
    const { body: card } = await add(canonical, { email: CLIENT.email }).expect(201);
    await bookOnline(ctx, salon, at(date, 10), { ...CLIENT, phone: '00 48 600 100 200' });
    await bookInSalon(ctx, salon, at(date, 11), { ...CLIENT, phone: '48600100200' });
    const request = {
      ...CLIENT,
      serviceId: salon.serviceId,
      staffId: salon.staffId,
      date,
      windowFrom: '10:00',
      windowTo: '10:30',
    };
    for (const phone of ['(600) 100 200', '0048600100200']) {
      await ctx
        .http()
        .post(`/v1/public/locations/${salon.slug}/waitlist`)
        .send({ ...request, phone })
        .expect(201);
    }
    expect(await ctx.prisma.waitlistEntry.findMany()).toMatchObject([{ phone: canonical }]);
    expect(await ctx.prisma.customer.findMany({ include: { appointments: true } })).toMatchObject([
      {
        id: card.id,
        phone: canonical,
        appointments: [{ customerId: card.id }, { customerId: card.id }],
      },
    ]);
  });

  it('reuses a unique phone-only card for parallel bookings by different specialists', async () => {
    const start = at(dayAhead(3), 10);
    await Promise.all(
      [salon.staffId, salon.otherStaffId].map((staffId) =>
        bookInSalon(ctx, { ...salon, staffId }, start, { name: CLIENT.name, phone: canonical }),
      ),
    );
    expect(await ctx.prisma.customer.count()).toBe(1);
    await bookInSalon(ctx, salon, at(dayAhead(3), 11), { name: CLIENT.name, phone: '600 100 200' });
    const cards = await ctx.prisma.customer.findMany({ include: { appointments: true } });
    expect(cards).toHaveLength(1);
    expect(cards[0]!.appointments).toHaveLength(3);
  });

  it('reuses the one visible card without editing it when the owner omits the email', async () => {
    const { body: card } = await add(canonical, { email: CLIENT.email }).expect(201);
    await bookInSalon(ctx, salon, at(dayAhead(3), 10), { name: CLIENT.name, phone: canonical });
    expect(await ctx.prisma.customer.findMany({ include: { appointments: true } })).toMatchObject([
      {
        id: card.id,
        email: CLIENT.email,
        version: card.version,
        appointments: [{ customerId: card.id }],
      },
    ]);
  });

  it('serializes a new client and a phone-only visit entered at the same time', async () => {
    // Hold inserts until both requests have reached either the insert or the phone lock.
    const pending = await ctx.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`LOCK TABLE customer IN SHARE MODE`;
      const booking = bookInSalon(ctx, salon, at(dayAhead(3), 10), {
        name: CLIENT.name,
        phone: canonical,
      });
      const creation = add('600 100 200').then((response) => response);
      const blocked = () => ctx.prisma.$queryRaw`
        SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'
          AND (query LIKE '%INSERT INTO%customer%' OR query LIKE '%pg_advisory_xact_lock%')`;
      await expect.poll(blocked).toHaveLength(2);
      return { booking, creation };
    });
    const [, result] = await Promise.all([pending.booking, pending.creation]);
    if (result.status === 409) expectError(result.body, 'CUSTOMER_PHONE_EXISTS');
    else expect(result.status).toBe(201);
    const cards = await ctx.prisma.customer.findMany({ include: { appointments: true } });
    expect(cards).toHaveLength(1);
    expect(cards[0]!.appointments).toHaveLength(1);
  });

  it('does not guess between two people who explicitly share a phone', async () => {
    await add(canonical).expect(201);
    await add('600100200', { name: 'Jan', allowDuplicatePhone: true }).expect(201);
    await bookInSalon(ctx, salon, at(dayAhead(3), 10), { name: 'Ola', phone: canonical });
    const visit = await ctx.prisma.appointment.findFirstOrThrow({ include: { customer: true } });
    expect(visit.customer?.name).toBe('Ola');
  });

  it('does not attach a new verified email to someone else’s card by phone alone', async () => {
    const { body } = await add(canonical, { email: 'other@example.com' }).expect(201);
    await bookOnline(ctx, salon, at(dayAhead(3), 10), { ...CLIENT, phone: '600100200' });
    expect(
      await ctx.prisma.customer.findUnique({
        where: { id: body.id },
        include: { appointments: true },
      }),
    ).toMatchObject({ email: 'other@example.com', phone: canonical, appointments: [] });
  });

  it('rejects a foreign card and keeps equal numbers in different salons independent', async () => {
    const other = await signUp(ctx, 'other@example.com');
    const { orgId } = await createOrgWithLocation(ctx, other, 'Other');
    const foreign = await ctx.prisma.customer.create({
      data: { organizationId: orgId, name: 'Other', phone: canonical },
    });
    await ctx
      .http()
      .post(salon.base + '/appointments')
      .set(salon.owner.auth)
      .send({
        staffId: salon.staffId,
        serviceId: salon.serviceId,
        start: at(dayAhead(3), 10),
        customerId: foreign.id,
      })
      .expect(404);
    expect(await search('600100200')).toEqual([]);
    await bookInSalon(ctx, salon, at(dayAhead(3), 10), {
      name: CLIENT.name,
      phone: '48 (600) 100 200',
    });
    expect(
      await ctx.prisma.customer.findUnique({
        where: { id: foreign.id },
        include: { appointments: true },
      }),
    ).toEqual({ ...foreign, appointments: [] });
    expect(await search(canonical)).toMatchObject([{ name: CLIENT.name, phone: canonical }]);
  });
});
