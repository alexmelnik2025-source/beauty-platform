import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CustomerPrivacyService } from '../src/booking/customer-privacy.service';
import type { AccountDeletionPreview } from '../src/client/account-deletion.responses';
import { unsubscribeToken } from '../src/booking/rebook-reminder';
import { createClientSession } from '../src/client/client-session';
import { ClientService } from '../src/client/client.service';
import { APP_CONFIG, type AppConfig } from '../src/config/config';
import { RateLimiterService } from '../src/common/rate-limiter.service';
import {
  at,
  bookInSalon,
  CLIENT,
  dayAhead,
  drainNow,
  lastCode,
  setUpSalon,
  type Salon,
} from './audit-notif-helpers';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  PASSWORD,
  resetState,
  type TestContext,
} from './helpers';

/** "Delete account" of a client (owner 01.01.2027). */

const ANNA = CLIENT.email;
const CARD = { name: CLIENT.name, phone: '+48600100200', email: ANNA };
const HOUR = 3_600_000;
const PARCEL = {
  name: CLIENT.name,
  phone: CARD.phone,
  street: 'Polna 2',
  postalCode: '00-001',
  city: 'Warszawa',
  country: 'PL',
  locale: 'pl',
};

let ctx: TestContext;
let salon: Salon;
/** A salon of another company that works in dollars. */
let dollars: { orgId: string; locationId: string; serviceId: string; staffId: string };
let anna: { authorization: string };

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  salon = await setUpSalon(ctx);
  const { orgId, locationId } = await createOrgWithLocation(ctx, salon.manager, 'Austin');
  await ctx.prisma.location.update({ where: { id: locationId }, data: { currency: 'USD' } });
  const service = await ctx.prisma.service.create({
    data: { locationId, name: 'Haircut', durationMinutes: 30, priceGrosze: 5_000 },
  });
  const staff = await ctx.prisma.staffMember.create({
    data: { locationId, displayName: 'Jim', services: { create: { serviceId: service.id } } },
  });
  dollars = { orgId, locationId, serviceId: service.id, staffId: staff.id };
  anna = await signIn(ANNA);
});

async function signIn(email: string) {
  const { token } = await ctx.prisma.$transaction((tx) =>
    createClientSession(tx, { email, clientType: 'mobile', userAgent: null }),
  );
  return { authorization: `Bearer ${token}` };
}

const preview = async (auth = anna): Promise<AccountDeletionPreview> =>
  (await ctx.http().get('/v1/client/account/deletion').set(auth).expect(200)).body;

const remove = (revision: string, auth: Record<string, string> = anna, code?: string) =>
  ctx
    .http()
    .post('/v1/client/account/delete')
    .set(auth)
    .send({ revision, ...(code ? { code } : {}) });

const person = (email = ANNA) => ctx.prisma.person.findUnique({ where: { email } });
const customer = (id: string) => ctx.prisma.customer.findUniqueOrThrow({ where: { id } });
const visit = (id: string) => ctx.prisma.appointment.findUniqueOrThrow({ where: { id } });

/** Anna's card at the salon that works in dollars, with a visit at `startAt`. */
async function dollarVisit(startAt: Date, extra: object = {}) {
  const card = await ctx.prisma.customer.upsert({
    where: { organizationId_email: { organizationId: dollars.orgId, email: ANNA } },
    create: { organizationId: dollars.orgId, ...CARD },
    update: {},
  });
  const endAt = new Date(+startAt + HOUR / 2);
  const { id } = await ctx.prisma.appointment.create({
    data: {
      locationId: dollars.locationId,
      staffId: dollars.staffId,
      serviceId: dollars.serviceId,
      customerId: card.id,
      status: 'confirmed',
      startAt,
      endAt,
      blockedUntil: endAt,
      source: 'manual',
      bufferMinutes: 0,
      durationMinutes: 30,
      priceGrosze: 5_000,
      ...extra,
    },
  });
  return { id, customerId: card.id };
}

async function bonuses(orgId: string, customerId: string, currency: string, balance: number) {
  const program = await ctx.prisma.loyaltyProgram.upsert({
    where: { organizationId: orgId },
    create: { organizationId: orgId, enabled: true },
    update: {},
  });
  const account = await ctx.prisma.loyaltyAccount.create({
    data: { programId: program.id, customerId, currency, balance, lifetimeEarned: balance },
  });
  await ctx.prisma.loyaltyTransaction.create({
    data: {
      accountId: account.id,
      type: 'earn',
      points: balance,
      balanceAfter: balance,
      dedupeKey: `test:${account.id}`,
    },
  });
  return account;
}

const order = (status: 'new' | 'accepted' | 'shipped' | 'delivered', extra: object = {}) =>
  ctx.prisma.shopOrder.create({
    data: {
      locationId: salon.locationId,
      tokenHash: Math.random().toString(36),
      name: CLIENT.name,
      email: ANNA,
      phone: CARD.phone,
      status,
      locale: 'pl',
      currency: 'PLN',
      shippingGrosze: 0,
      totalGrosze: 3_000,
      items: { create: { name: 'Pasta', unitPriceGrosze: 3_000, quantity: 1 } },
      ...extra,
    },
  });

it('deletes the account and its data in every salon, and keeps what the salons need', async () => {
  const me = (await person())!;
  // Warsaw: a past visit with a product put aside, and one in an hour, past the salon's deadline.
  const past = await bookInSalon(ctx, salon, at(dayAhead(2), 10), CARD);
  const { customerId } = await visit(past.id);
  await ctx.prisma.appointment.update({
    where: { id: past.id },
    data: {
      status: 'completed',
      startAt: new Date(Date.now() - 48 * HOUR),
      endAt: new Date(Date.now() - 47 * HOUR),
      blockedUntil: new Date(Date.now() - 47 * HOUR),
    },
  });
  const product = await ctx.prisma.product.create({
    data: { locationId: salon.locationId, name: 'Wosk', priceGrosze: 4_000, stockQuantity: 1 },
  });
  const aside = await ctx.prisma.productReservation.create({
    data: {
      locationId: salon.locationId,
      appointmentId: past.id,
      productId: product.id,
      name: 'Wosk',
      quantity: 1,
      unitPriceGrosze: 4_000,
      afterVisitPickup: true,
    },
  });
  const review = await ctx.prisma.visitReview.create({
    data: {
      appointmentId: past.id,
      locationId: salon.locationId,
      staffId: salon.staffId,
      rating: 5,
      text: 'Super!',
    },
  });
  const soon = await bookInSalon(ctx, salon, at(dayAhead(3), 12), CARD);
  const zloty = await bonuses(salon.orgId, customerId!, 'PLN', 2_500);
  await ctx.prisma.loyaltyAccount.update({
    where: { id: zloty.id },
    data: {
      reservedGrosze: 1_000,
      coupons: { create: { code: 'AAAA-BBBB', name: '-10%', kind: 'discount_percent', cost: 0 } },
    },
  });
  const inAnHour = new Date(Date.now() + HOUR);
  await ctx.prisma.appointment.update({
    where: { id: soon.id },
    data: {
      reservedBonusGrosze: 1_000,
      startAt: inAnHour,
      endAt: new Date(+inAnHour + HOUR / 2),
      blockedUntil: new Date(+inAnHour + HOUR / 2),
    },
  });
  // Austin: a visit next week and bonuses in dollars.
  const there = await dollarVisit(new Date(Date.now() + 7 * 24 * HOUR));
  const cents = await bonuses(dollars.orgId, there.customerId, 'USD', 1_200);
  // A gift card that has paid for a part of the visit to come, and one that is used up.
  const voucher = { locationId: salon.locationId, amountGrosze: 10_000, personId: me.id };
  const gift = await ctx.prisma.giftVoucher.create({
    data: {
      ...voucher,
      code: 'K7MP4RTX',
      balanceGrosze: 4_000,
      uses: { create: { amountGrosze: 6_000, appointmentId: soon.id } },
    },
  });
  await ctx.prisma.giftVoucher.create({ data: { ...voucher, code: 'USED2345', balanceGrosze: 0 } });
  await ctx.prisma.giftVoucherOrder.create({
    data: {
      locationId: dollars.locationId,
      personId: me.id,
      number: 1234,
      amountGrosze: 2_000,
      buyerName: CLIENT.name,
      gift: false,
      expiresAt: new Date(Date.now() + HOUR),
    },
  });
  const pickup = await order('accepted', { personId: me.id, pickupAt: inAnHour });
  const bought = await order('delivered', { personId: me.id });
  const entry = await ctx.prisma.waitlistEntry.create({
    data: {
      locationId: salon.locationId,
      serviceId: salon.serviceId,
      date: new Date(`${dayAhead(5)}T00:00:00Z`),
      name: CLIENT.name,
      email: ANNA,
      tokenHash: 'waiting',
    },
  });
  await ctx.prisma.clientFavorite.create({
    data: { personId: me.id, locationId: salon.locationId },
  });
  const { id: staffId } = await ctx.prisma.staffMember.findFirstOrThrow();
  await ctx.prisma.clientFavoriteStaff.create({ data: { personId: me.id, staffId } });
  await ctx.prisma.searchAlert.create({
    data: {
      personId: me.id,
      conditions: { q: 'strzyżenie' },
      date: new Date(`${dayAhead(5)}T00:00:00Z`),
      locale: 'pl',
      expiresAt: new Date(Date.now() + 5 * 86_400_000),
      offers: { create: { staffId, serviceId: salon.serviceId } },
    },
  });
  const second = await signIn(ANNA);
  const session = await ctx.prisma.clientSession.findFirstOrThrow();
  await ctx.prisma.clientPushDevice.create({
    data: {
      personId: me.id,
      sessionId: session.id,
      token: 'ExponentPushToken[1]',
      platform: 'ios',
    },
  });

  const shown = await preview();
  expect(shown).toMatchObject({
    email: ANNA,
    codeRequired: false,
    blockers: [],
    vouchers: [{ id: gift.id, code: 'K7MP4RTX', balanceGrosze: 10_000, currency: 'PLN' }],
    visits: [
      { id: soon.id, salonName: 'Barber Centrum', serviceName: 'Strzyżenie' },
      { id: there.id, salonName: 'Austin Centrum', serviceName: 'Haircut' },
    ],
    orders: [{ id: pickup.id }],
    products: [{ name: 'Wosk', quantity: 1, salonName: 'Barber Centrum' }],
    voucherOrders: [{ amountGrosze: 2_000, currency: 'USD', salonName: 'Austin Centrum' }],
    waitlist: [{ serviceName: 'Strzyżenie', date: dayAhead(5) }],
    coupons: [{ name: '-10%', salonName: 'Barber Centrum' }],
  });
  expect(shown.bonuses).toHaveLength(2);
  expect(shown.bonuses).toEqual(
    expect.arrayContaining([
      { salonName: 'Barber Centrum', amountGrosze: 2_500, currency: 'PLN' },
      { salonName: 'Austin Centrum', amountGrosze: 1_200, currency: 'USD' },
    ]),
  );

  ctx.mail.clear();
  const res = await remove(shown.revision).expect(200);
  expect(res.body).toEqual({ visits: shown.visits.map(({ customerName: _, ...v }) => v) });

  // The account, on every device.
  expect(await person()).toBeNull();
  for (const auth of [anna, second]) await ctx.http().get('/v1/client/me').set(auth).expect(401);
  expect(await ctx.prisma.clientPushDevice.count()).toBe(0);
  expect(await ctx.prisma.clientFavorite.count()).toBe(0);
  expect(await ctx.prisma.clientFavoriteStaff.count()).toBe(0);
  expect(await ctx.prisma.searchAlert.count()).toBe(0);

  // The visits are free, without a fine, and the cards have no name.
  for (const id of [soon.id, there.id]) {
    expect(await visit(id)).toMatchObject({
      status: 'cancelled',
      cancelledBy: 'customer',
      reservedBonusGrosze: 0,
    });
  }
  expect((await visit(past.id)).status).toBe('completed');
  for (const id of [customerId!, there.customerId]) {
    expect(await customer(id)).toMatchObject({ name: '—', phone: '', email: null });
    expect((await customer(id)).anonymizedAt).not.toBeNull();
  }

  expect(
    await ctx.prisma.visitReview.findUniqueOrThrow({ where: { id: review.id } }),
  ).toMatchObject({ rating: 5, text: 'Super!' });

  // The sums of the salons stay right.
  for (const { id, lost } of [
    { id: zloty.id, lost: 2_500 },
    { id: cents.id, lost: 1_200 },
  ]) {
    const account = await ctx.prisma.loyaltyAccount.findUniqueOrThrow({
      where: { id },
      include: { transactions: { orderBy: { id: 'asc' } }, coupons: true },
    });
    expect(account).toMatchObject({ balance: 0, reservedGrosze: 0 });
    expect(account.transactions.reduce((sum, t) => sum + t.points, 0)).toBe(0);
    expect(account.transactions.at(-1)).toMatchObject({ type: 'expire', points: -lost });
    expect(account.coupons.every((c) => c.status === 'cancelled')).toBe(true);
  }

  // The gift card works by its code, with the money of the cancelled visit back on it.
  expect(await ctx.prisma.giftVoucher.findUniqueOrThrow({ where: { id: gift.id } })).toMatchObject({
    balanceGrosze: 10_000,
    personId: null,
    cancelledAt: null,
  });
  expect(await ctx.prisma.giftVoucherOrder.findFirstOrThrow()).toMatchObject({
    status: 'cancelled',
    buyerName: '—',
    personId: null,
  });

  // What was put aside is free, and the finished order stays without the contact.
  const rows = await ctx.prisma.shopOrder.findMany({ orderBy: { id: 'asc' } });
  expect(rows.map((o) => o.status).sort()).toEqual(['cancelled', 'delivered']);
  for (const o of rows) expect(o).toMatchObject({ email: '', phone: null, personId: null });
  expect(rows.find((o) => o.id === bought.id)!.name).toMatch(/^#/);
  expect(
    (await ctx.prisma.productReservation.findUniqueOrThrow({ where: { id: aside.id } })).status,
  ).toBe('cancelled');
  expect(
    await ctx.prisma.waitlistEntry.findUniqueOrThrow({ where: { id: entry.id } }),
  ).toMatchObject({ status: 'cancelled', name: '—', phone: null });

  // The salon hears about it in the usual way; nothing is sent to the address any more.
  await drainNow(ctx);
  expect(ctx.mail.allTo(ANNA)).toEqual([]);
  const told = ctx.mail.allTo('owner@example.com').map((m) => m.text);
  expect(told.length).toBeGreaterThan(0);
  expect(told.join()).not.toMatch(/Anna|600100200/);
  const bell = await ctx.prisma.notification.findMany({
    where: { organizationId: salon.orgId, type: 'appointment.cancelled' },
  });
  expect(bell.length).toBeGreaterThan(0);

  // Nowhere in the database.
  for (const { table_name } of await ctx.prisma.$queryRaw<{ table_name: string }[]>`
    SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`) {
    const left = await ctx.prisma.$queryRawUnsafe<{ row: string }[]>(
      `SELECT t::text AS row FROM "${table_name}" t
       WHERE t::text ILIKE '%anna.client%' OR t::text LIKE '%Anna Testowa%'`,
    );
    expect(left, table_name).toEqual([]);
  }
});

it('does not touch a card that only shares the phone number', async () => {
  const mother = await bookInSalon(ctx, salon, at(dayAhead(2), 10), {
    name: 'Maria Testowa',
    phone: CARD.phone,
    email: 'maria@example.com',
  });
  const nameless = await bookInSalon(ctx, salon, at(dayAhead(2), 12), {
    name: 'Anna Testowa',
    phone: CARD.phone,
  });
  const shown = await preview();
  expect(shown.visits).toEqual([]);
  await remove(shown.revision).expect(200);
  for (const { id } of [mother, nameless]) {
    const { status, customerId } = await visit(id);
    expect(status).toBe('confirmed');
    expect((await customer(customerId!)).anonymizedAt).toBeNull();
  }
});

describe('the same person', () => {
  const grownOld = () =>
    ctx.prisma.clientSession.updateMany({ data: { createdAt: new Date(Date.now() - HOUR) } });

  it('asks for a fresh code when the sign-in is not recent', async () => {
    await grownOld();
    const { revision, codeRequired } = await preview();
    expect(codeRequired).toBe(true);
    expectError((await remove(revision).expect(403)).body, 'CONFIRMATION_REQUIRED');

    await ctx.http().post('/v1/client/auth/code').send({ email: ANNA }).expect(202);
    const code = lastCode(ctx, ANNA);
    const wrong = code === '000000' ? '000001' : '000000';
    expectError((await remove(revision, anna, wrong)).body, 'INVALID_CODE');
    expect(await ctx.prisma.clientLoginCode.findFirstOrThrow()).toMatchObject({ attempts: 1 });
    expect(await person()).not.toBeNull();

    await remove(revision, anna, code).expect(200);
    expect(await person()).toBeNull();
    expect(await ctx.prisma.clientLoginCode.count()).toBe(0);
  });

  it("does not take somebody else's code", async () => {
    await grownOld();
    await ctx.http().post('/v1/client/auth/code').send({ email: 'eve@example.com' }).expect(202);
    const { revision } = await preview();
    const res = await remove(revision, anna, lastCode(ctx, 'eve@example.com'));
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await person()).not.toBeNull();
  });

  it('needs the session of the client, not of the salon', async () => {
    await ctx.http().get('/v1/client/account/deletion').expect(401);
    await ctx.http().get('/v1/client/account/deletion').set(salon.owner.auth).expect(401);
    const { revision } = await preview();
    await remove(revision, {}).expect(401);
    await remove(revision, salon.owner.auth).expect(401);
    expect(await person()).not.toBeNull();
  });
});

it('gives the same answer to a repeat and to two requests at once', async () => {
  const { id } = await bookInSalon(ctx, salon, at(dayAhead(2), 10), CARD);
  const { revision } = await preview();
  const both = await Promise.all([remove(revision), remove(revision)]);
  expect(both.map((r) => r.status)).toEqual([200, 200]);
  expect(both[0].body).toEqual(both[1].body);
  expect(both[0].body.visits).toMatchObject([{ id }]);
  expect((await remove(revision).expect(200)).body).toEqual(both[0].body);
  expect(
    await ctx.prisma.appointmentEvent.count({ where: { appointmentId: id, type: 'cancelled' } }),
  ).toBe(1);
  // Only for the session that deleted the account.
  await remove(revision, { authorization: 'Bearer somebody-else' }).expect(401);
});

it('the same e-mail can start again as a new, empty client', async () => {
  const old = await bookInSalon(ctx, salon, at(dayAhead(2), 10), CARD);
  const before = await visit(old.id);
  await remove((await preview()).revision).expect(200);
  const again = await signIn(ANNA);
  expect(await preview(again)).toMatchObject({ visits: [], bonuses: [], vouchers: [] });
  const list = await ctx.http().get('/v1/client/appointments?scope=past').set(again).expect(200);
  expect(list.body.items).toEqual([]);
  const next = await visit((await bookInSalon(ctx, salon, at(dayAhead(3), 10), CARD)).id);
  expect(next.customerId).not.toBe(before.customerId);
  // The new account does not get the answer of the old one.
  await remove((await preview(again)).revision, again).expect(200);
});

it('keeps the salon account of somebody who works there', async () => {
  const email = 'kasia@example.com';
  await bookInSalon(ctx, salon, at(dayAhead(2), 10), { ...CARD, email });
  const kasia = await signIn(email);
  await remove((await preview(kasia)).revision, kasia).expect(200);
  expect(await person(email)).toBeNull();
  await ctx.http().get('/v1/me').set(salon.kasia.auth).expect(200);
  await ctx.http().post('/v1/auth/login').send({ email, password: PASSWORD }).expect(200);
});

describe('what must be finished first', () => {
  const blocked = async (blockers: object[]) => {
    const shown = await preview();
    expect(shown.blockers).toMatchObject(blockers);
    expectError((await remove(shown.revision).expect(409)).body, 'ACCOUNT_DELETION_BLOCKED');
    expect(await person()).not.toBeNull();
  };

  it('an order on its way', async () => {
    const { id } = await order('shipped', { personId: (await person())!.id });
    const name = '#' + id.slice(0, 8).toUpperCase();
    await blocked([{ kind: 'order_shipped', salonName: 'Barber Centrum', name }]);
    await ctx.prisma.shopOrder.update({ where: { id }, data: { status: 'delivered' } });
    await remove((await preview()).revision).expect(200);
  });

  it('a visit that is going on', async () => {
    const { id } = await dollarVisit(new Date(Date.now() - 60_000));
    await blocked([{ kind: 'visit_in_progress', salonName: 'Austin Centrum', name: 'Haircut' }]);
    expect((await visit(id)).status).toBe('confirmed');
  });
});

it('deletes nothing that the client has not seen', async () => {
  const { revision } = await preview();
  const { id } = await bookInSalon(ctx, salon, at(dayAhead(2), 10), CARD);
  expectError((await remove(revision).expect(409)).body, 'ACCOUNT_CHANGED');
  expect((await visit(id)).status).toBe('confirmed');
  await remove((await preview()).revision).expect(200);
});

it('is all or nothing', async () => {
  const { id } = await bookInSalon(ctx, salon, at(dayAhead(2), 10), CARD);
  await dollarVisit(new Date(Date.now() + 24 * HOUR));
  const { revision } = await preview();
  const privacy = ctx.app.get(CustomerPrivacyService);
  const erase = privacy.erase.bind(privacy);
  let cards = 0;
  const spy = vi.spyOn(privacy, 'erase').mockImplementation((...args) => {
    cards += 1;
    if (cards === 2) return Promise.reject(new Error('connection lost'));
    return erase(...args);
  });
  try {
    await remove(revision).expect(500);
  } finally {
    spy.mockRestore();
  }
  expect(await person()).not.toBeNull();
  expect((await visit(id)).status).toBe('confirmed');
  expect(await ctx.prisma.customer.count({ where: { email: ANNA } })).toBe(2);
  await remove(revision).expect(200);
});

it('a booking finished at the same moment never outlives the account', async () => {
  for (let round = 0; round < 6; round += 1) {
    ctx.app.get(RateLimiterService).reset();
    const auth = await signIn(ANNA);
    const hold = await ctx
      .http()
      .post(`/v1/public/locations/${salon.slug}/holds`)
      .send({
        serviceId: salon.serviceId,
        staffId: salon.staffId,
        start: at(dayAhead(2 + round), 10),
      })
      .expect(201);
    const { revision } = await preview(auth);
    const book = () =>
      ctx.http().post(`/v1/client/holds/${hold.body.holdId}/confirm`).set(auth).send({
        holdToken: hold.body.holdToken,
        name: CLIENT.name,
        phone: CARD.phone,
        acceptTerms: true,
      });
    const [deleted, booked] = await Promise.all([remove(revision, auth), book()]);
    expect([200, 409]).toContain(deleted.status);
    expect([200, 401]).toContain(booked.status);
    expect(deleted.status === 200).toBe(booked.status === 401);
    if (deleted.status === 409) await remove((await preview(auth)).revision, auth).expect(200);
    expect(await ctx.prisma.customer.count({ where: { email: ANNA } })).toBe(0);
    expect(
      await ctx.prisma.appointment.count({
        where: { status: 'confirmed', customer: { anonymizedAt: { not: null } } },
      }),
    ).toBe(0);
  }
});

/** A visit at the salon `hours` ago that took place. */
async function came(hours: number, slot: number, extra: object = {}) {
  const { id, version } = await bookInSalon(ctx, salon, at(dayAhead(2 + slot), 10), CARD);
  const startAt = new Date(Date.now() - hours * HOUR);
  const endAt = new Date(+startAt + HOUR / 2);
  const { customerId } = await ctx.prisma.appointment.update({
    where: { id },
    data: {
      status: 'completed',
      bookedInApp: true,
      startAt,
      endAt,
      blockedUntil: endAt,
      ...extra,
    },
  });
  return { id, version, customerId: customerId! };
}
const pay = (id: string, body: object) =>
  ctx
    .http()
    .post(`${salon.base}/appointments/${id}/payment`)
    .set(salon.owner.auth)
    .send({ paid: true, ...body });
const sums = async (customerId: string) =>
  (
    await ctx.prisma.loyaltyAccount.findMany({
      where: { customerId },
      include: { transactions: true },
    })
  ).map((a) => [a.balance, a.transactions.reduce((sum, t) => sum + t.points, 0)]);
/** Deletes the account also when something changed since the preview. */
async function removeAtLast(first: { status: number }, auth: { authorization: string }) {
  expect([200, 409]).toContain(first.status);
  if (first.status === 409) await remove((await preview(auth)).revision, auth).expect(200);
}
/** Every request starts while this row is locked, so that all of them are under way together. */
async function whileLocked(table: 'gift_voucher', id: string, work: () => Promise<void>) {
  await ctx.prisma.$transaction(
    async (tx) => {
      await tx.$queryRawUnsafe(`SELECT id FROM ${table} WHERE id = $1::uuid FOR UPDATE`, id);
      await work();
    },
    { timeout: 20_000 },
  );
}
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

it('a payment at the same moment is taken, and its bonuses stay counted', async () => {
  for (let round = 0; round < 5; round += 1) {
    ctx.app.get(RateLimiterService).reset();
    const auth = await signIn(ANNA);
    const { id, version, customerId } = await came(2 + round, round);
    await bonuses(salon.orgId, customerId, 'PLN', 900);
    const { revision } = await preview(auth);
    const paying = pay(id, { version, method: 'cash' }).then((r) => r);
    await pause(round * 5);
    const deleted = await remove(revision, auth);
    expect((await paying).status).toBe(200);
    await removeAtLast(deleted, auth);
    expect((await visit(id)).paidAt).not.toBeNull();
    expect(await sums(customerId)).toEqual([[0, 0]]);
    expect((await customer(customerId)).name).toBe('—');
  }
});

describe('a gift card paid with at the same moment', { timeout: 30_000 }, () => {
  const voucher = (code: string) =>
    ctx.prisma.giftVoucher.create({
      data: { locationId: salon.locationId, code, amountGrosze: 50_000, balanceGrosze: 50_000 },
    });

  it.each(['the voucher screen', 'the payment of the visit'])('%s: never a 500', async (way) => {
    for (let round = 0; round < 3; round += 1) {
      ctx.app.get(RateLimiterService).reset();
      const auth = await signIn(ANNA);
      const { id, version } = await came(3 + round, round);
      const { priceGrosze } = await visit(id);
      const code = `AAAA222${2 + round}`;
      const gift = await voucher(code);
      const { revision } = await preview(auth);
      const requests: Promise<{ status: number }>[] = [];
      await whileLocked('gift_voucher', gift.id, async () => {
        requests.push(
          way === 'the voucher screen'
            ? ctx
                .http()
                .post(`${salon.base}/gift-vouchers/${gift.id}/redeem`)
                .set(salon.owner.auth)
                .send({ amountGrosze: 1_000, appointmentId: id })
                .then((r) => r)
            : pay(id, {
                version,
                checkout: {
                  tipGrosze: 0,
                  totalGrosze: priceGrosze,
                  method: 'voucher',
                  voucherCode: code,
                },
              }).then((r) => r),
        );
        await pause(300);
        requests.push(remove(revision, auth).then((r) => r));
        await pause(round === 1 ? 1_500 : 300);
      });
      const [paid, deleted] = await Promise.all(requests);
      expect(paid!.status).toBe(200);
      await removeAtLast(deleted!, auth);
      const after = await ctx.prisma.giftVoucher.findUniqueOrThrow({ where: { id: gift.id } });
      expect(after.personId).toBeNull();
      expect(after.balanceGrosze).toBe(
        50_000 - (way === 'the voucher screen' ? 1_000 : priceGrosze),
      );
    }
  });

  it('an ordered gift card is sold once or cancelled', async () => {
    for (let round = 0; round < 4; round += 1) {
      ctx.app.get(RateLimiterService).reset();
      const auth = await signIn(ANNA);
      const { id } = await ctx.prisma.giftVoucherOrder.create({
        data: {
          locationId: salon.locationId,
          personId: (await person())!.id,
          number: 1_000 + round,
          amountGrosze: 2_000,
          buyerName: CLIENT.name,
          gift: false,
          expiresAt: new Date(Date.now() + HOUR),
        },
      });
      const { revision } = await preview(auth);
      const [paid, deleted] = await Promise.all([
        ctx
          .http()
          .post(`${salon.base}/gift-voucher-orders/${id}/pay`)
          .set(salon.owner.auth)
          .send({ paymentMethod: 'cash' }),
        remove(revision, auth),
      ]);
      expect([200, 409]).toContain(paid.status);
      await removeAtLast(deleted, auth);
      const after = await ctx.prisma.giftVoucherOrder.findUniqueOrThrow({
        where: { id },
        include: { voucher: true },
      });
      expect(after).toMatchObject({
        status: paid.status === 200 ? 'paid' : 'cancelled',
        buyerName: '—',
        personId: null,
      });
      if (paid.status === 200)
        expect(after.voucher).toMatchObject({ personId: null, recipient: null });
    }
  });
});

describe('a parcel ordered without signing in', () => {
  async function guestParcel() {
    const loc = await ctx.http().get(salon.base).set(salon.owner.auth).expect(200);
    await ctx
      .http()
      .patch(salon.base)
      .set(salon.owner.auth)
      .send({
        version: loc.body.version,
        shopFulfillment: ['pickup_at_salon', 'shipping'],
        shippingPriceGrosze: 1_500,
      })
      .expect(200);
    const product = await ctx
      .http()
      .post(salon.base + '/products')
      .set(salon.owner.auth)
      .send({ name: 'Wosk', priceGrosze: 3_000, stockQuantity: 2, inSalonShop: true })
      .expect(201);
    const orders = `/v1/public/locations/${salon.slug}/shop/orders`;
    await ctx
      .http()
      .post(orders + '/code')
      .send({ email: ANNA })
      .expect(202);
    await ctx
      .http()
      .post(orders)
      .set('Idempotency-Key', 'guest-order-1')
      .send({
        ...PARCEL,
        email: ANNA,
        code: lastCode(ctx, ANNA),
        items: [{ productId: product.body.id, quantity: 1 }],
      })
      .expect(201);
    return (await ctx.prisma.shopOrder.findFirstOrThrow()).id;
  }
  const move = (id: string, body: object) =>
    ctx
      .http()
      .post(`${salon.base}/shop/orders/${id}/status`)
      .set(salon.owner.auth)
      .send(body)
      .expect(200);

  it.each(['new', 'accepted'])('%s: shown, cancelled, and the salon is told', async (status) => {
    const id = await guestParcel();
    if (status === 'accepted') await move(id, { status });
    const shown = await preview();
    expect(shown.orders).toMatchObject([{ id }]);
    await remove(shown.revision).expect(200);
    const after = await ctx.prisma.shopOrder.findUniqueOrThrow({ where: { id } });
    expect(after).toMatchObject({ status: 'cancelled', street: null, phone: null, email: '' });
    const [bell] = await ctx.prisma.notification.findMany({
      where: { type: 'shop.order_cancelled' },
    });
    expect(JSON.stringify(bell)).toContain(id.slice(0, 8).toUpperCase());
    expect(JSON.stringify(bell)).not.toMatch(/Anna|Polna|600100200/);
  });

  it('on its way: must arrive first, but not for ever', async () => {
    const id = await guestParcel();
    await move(id, { status: 'accepted' });
    await move(id, { status: 'shipped', carrier: 'dpd', trackingNumber: '123' });
    const shown = await preview();
    expect(shown.blockers).toMatchObject([{ kind: 'order_shipped' }]);
    expectError((await remove(shown.revision).expect(409)).body, 'ACCOUNT_DELETION_BLOCKED');
    const daysAgo = (days: number) => ({ shippedAt: new Date(Date.now() - days * 24 * HOUR) });
    await ctx.prisma.shopOrder.update({ where: { id }, data: daysAgo(29) });
    expect((await preview()).blockers).toHaveLength(1);
    await ctx.prisma.shopOrder.update({ where: { id }, data: daysAgo(31) });
    await remove((await preview()).revision).expect(200);
    // The salon can still close it; nobody is written to.
    expect(await ctx.prisma.shopOrder.findUniqueOrThrow({ where: { id } })).toMatchObject({
      status: 'shipped',
      street: null,
      email: '',
    });
    await move(id, { status: 'delivered' });
    expect(await ctx.prisma.shopOrderMail.count({ where: { recipient: { in: ['', ANNA] } } })).toBe(
      0,
    );
  });
});

it('says whose visit it is when the card has another name', async () => {
  // Typed by the salon; the client has never booked, so nobody knows their own name.
  await bookInSalon(ctx, salon, at(dayAhead(3), 10), {
    name: 'Maria Obca',
    phone: '+48700700700',
    email: ANNA,
  });
  expect((await preview()).visits).toMatchObject([{ customerName: 'Maria Obca' }]);
  // Booked online in Austin: now the own name is known, and only the other one is said.
  await dollarVisit(new Date(Date.now() + 9 * 24 * HOUR), { source: 'online' });
  const shown = await preview();
  expect(shown.visits.map((v) => v.customerName)).toEqual(['Maria Obca', null]);
  const { body } = await remove(shown.revision).expect(200);
  expect(JSON.stringify(body)).not.toContain('Maria');
});

it('nothing is written on an erased card later', async () => {
  const { id, customerId } = await came(3, 0, { reservedBonusGrosze: 1_000, status: 'confirmed' });
  const account = await bonuses(salon.orgId, customerId, 'PLN', 2_500);
  await ctx.prisma.loyaltyAccount.update({
    where: { id: account.id },
    data: { reservedGrosze: 1_000 },
  });
  await ctx.prisma.consentRecord.create({
    data: { customerId, type: 'marketing', version: '1', granted: true, ip: '203.0.113.9' },
  });
  await remove((await preview()).revision).expect(200);
  expect(await sums(customerId)).toEqual([[1_000, 1_000]]);

  // The visit did not take place: the bonuses held for it have nobody to go back to.
  const { version } = await visit(id);
  await ctx
    .http()
    .post(`${salon.base}/appointments/${id}/status`)
    .set(salon.owner.auth)
    .send({ version, status: 'no_show' })
    .expect(200);
  expect(await sums(customerId)).toEqual([[0, 0]]);

  // The link at the bottom of an old e-mail.
  const { JWT_ACCESS_SECRET } = ctx.app.get<AppConfig>(APP_CONFIG);
  const token = unsubscribeToken(JWT_ACCESS_SECRET, customerId);
  await ctx.http().post('/v1/public/unsubscribe').send({ token }).expect(200);
  expect(await ctx.prisma.consentRecord.findMany({ where: { customerId } })).toMatchObject([
    { version: '1', ip: null },
  ]);
});

it('a request let in before the deletion is told to sign in again', async () => {
  await ctx.prisma.giftVoucherSettings.create({
    data: { locationId: salon.locationId, enabled: true },
  });
  const clients = ctx.app.get(ClientService);
  const session = await clients.authenticate(anna.authorization.slice(7));
  await remove((await preview()).revision).expect(200);
  const guard = vi.spyOn(clients, 'authenticate').mockResolvedValue(session);
  try {
    const attempts = [
      () =>
        ctx
          .http()
          .post('/v1/client/gift-voucher-orders')
          .set('Idempotency-Key', 'late-gift-1')
          .send({
            slug: salon.slug,
            amountGrosze: 10_000,
            buyerName: CLIENT.name,
          }),
      () => ctx.http().put(`/v1/client/favorites/${salon.slug}`),
      () => ctx.http().patch('/v1/client/me').send({ locale: 'en' }),
      () =>
        ctx
          .http()
          .post(`/v1/client/locations/${salon.slug}/shop/orders`)
          .set('Idempotency-Key', 'late-order-1')
          .send({ ...PARCEL, items: [{ productId: salon.serviceId, quantity: 1 }] }),
    ];
    for (const attempt of attempts)
      expectError((await attempt().set(anna).expect(401)).body, 'UNAUTHORIZED');
  } finally {
    guard.mockRestore();
  }
  expect(await ctx.prisma.giftVoucherOrder.count()).toBe(0);
  expect(await ctx.prisma.shopOrder.count()).toBe(0);
});

it('tells the salon only about the visit that the deletion cancels, and not who it was', async () => {
  const earlier = await bookInSalon(ctx, salon, at(dayAhead(3), 10), CARD);
  const ahead = await bookInSalon(ctx, salon, at(dayAhead(4), 15), CARD);
  await ctx
    .http()
    .post(`/v1/client/appointments/${earlier.id}/cancel`)
    .set(anna)
    .send({ reason: 'Jestem chora' })
    .expect(200);
  // The letter about the visit cancelled before is still waiting.
  const { revision } = await preview();
  await remove(revision).expect(200);
  ctx.mail.clear();
  await drainNow(ctx);
  const told = ctx.mail.allTo('owner@example.com');
  expect(told).toHaveLength(1);
  const letter = JSON.stringify(told[0]);
  expect(letter).toContain('15:00');
  for (const secret of [CLIENT.name, CARD.phone, CARD.phone.slice(-9), ANNA, 'Jestem chora'])
    expect(letter).not.toContain(secret);
  expect(ctx.mail.allTo(ANNA)).toEqual([]);
  expect((await visit(ahead.id)).status).toBe('cancelled');
});
