import { createHash, createHmac } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { BookingBansService } from '../src/cancellation-guard/booking-bans.service';
import { createClientSession } from '../src/client/client-session';
import { APP_CONFIG, type AppConfig } from '../src/config/config';
import {
  at,
  bookInSalon,
  CLIENT,
  dayAhead,
  lastCode,
  setUpSalon,
  type Salon,
} from './audit-notif-helpers';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  resetState,
  type TestContext,
} from './helpers';

/** A salon's ban on online booking survives the client's own deletion (owner 02.01.2027). */

const ANNA = CLIENT.email;
const CARD = { name: CLIENT.name, phone: '+48600100200', email: ANNA };
const DAY = 24 * 3_600_000;

let ctx: TestContext;
let salon: Salon;
let otherOrg: string;
let bans: BookingBansService;
let slot: number;

beforeAll(async () => {
  ctx = await createTestApp();
  bans = ctx.app.get(BookingBansService);
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  slot = 0;
  salon = await setUpSalon(ctx);
  otherOrg = (await createOrgWithLocation(ctx, salon.manager, 'Austin')).orgId;
});

async function signIn(email = ANNA) {
  const { token } = await ctx.prisma.$transaction((tx) =>
    createClientSession(tx, { email, clientType: 'mobile', userAgent: null }),
  );
  return { authorization: `Bearer ${token}` };
}

const card = (organizationId = salon.orgId) =>
  ctx.prisma.customer.findUnique({
    where: { organizationId_email: { organizationId, email: ANNA } },
  });

const setRule = (customerId: string, rule: string) =>
  ctx
    .http()
    .put(`${salon.base}/cancellation-guard/clients/${customerId}/rule`)
    .set(salon.owner.auth)
    .send({ rule })
    .expect(200);

const addClient = (body: object = CARD) =>
  ctx.http().post(`/v1/organizations/${salon.orgId}/customers`).set(salon.owner.auth).send(body);

async function preview(auth: Record<string, string>) {
  return (await ctx.http().get('/v1/client/account/deletion').set(auth).expect(200)).body;
}

/** Signs in and deletes the account; answers what the client was shown. */
async function deleteAccount() {
  const auth = await signIn();
  const shown = await preview(auth);
  await ctx
    .http()
    .post('/v1/client/account/delete')
    .set(auth)
    .send({ revision: shown.revision })
    .expect(200);
  return shown;
}

/** Anna's card with the ban set by the salon in the usual way, and then no account any more. */
async function banned(rule = 'phone_only') {
  const { id } = (await addClient().expect(201)).body;
  await setRule(id, rule);
  return { id, shown: await deleteAccount() };
}

async function hold() {
  const start = at(dayAhead(3), 8 + (slot += 1));
  const res = await ctx
    .http()
    .post(`/v1/public/locations/${salon.slug}/holds`)
    .send({ serviceId: salon.serviceId, staffId: salon.staffId, start })
    .expect(201);
  return res.body as { holdId: string; holdToken: string };
}

/** Books as a guest with a code; by default the code goes to the e-mail. */
async function book(extra: object = {}) {
  const { holdId, holdToken } = await hold();
  const sent = await ctx
    .http()
    .post(`/v1/public/holds/${holdId}/code`)
    .send({ holdToken, ...CLIENT, ...extra })
    .expect(202);
  const code =
    sent.body.channel === 'sms'
      ? ctx.sms.lastTo('+48600100200')?.text.match(/\b(\d{6})\b/)?.[1]
      : lastCode(ctx, ANNA);
  return ctx.http().post(`/v1/public/holds/${holdId}/confirm`).send({ holdToken, code });
}

async function bookSignedIn(auth: Record<string, string>) {
  const { holdId, holdToken } = await hold();
  return ctx
    .http()
    .post(`/v1/client/holds/${holdId}/confirm`)
    .set(auth)
    .send({ holdToken, name: CLIENT.name, phone: CARD.phone, locale: 'pl', acceptTerms: true });
}

it('keeps only a keyed mark, different in every salon, and tells the client so', async () => {
  await ctx.prisma.customer.create({
    data: { organizationId: otherOrg, ...CARD, guardRule: 'approval' },
  });
  const { shown } = await banned();
  expect(shown.banKept).toBe(true);
  // Not said which salon, and nobody sees it without signing in.
  expect(JSON.stringify(shown)).not.toMatch(/Barber|Austin|phone_only/);
  await ctx.http().get('/v1/client/account/deletion').expect(401);

  const rows = await ctx.prisma.bookingBan.findMany();
  expect(rows).toHaveLength(2);
  expect(rows.find((r) => r.organizationId === salon.orgId)?.rule).toBe('phone_only');
  expect(rows.find((r) => r.organizationId === otherOrg)?.rule).toBe('approval');
  expect(rows[0]!.mark).not.toBe(rows[1]!.mark);
  const { JWT_ACCESS_SECRET } = ctx.app.get<AppConfig>(APP_CONFIG);
  for (const row of rows) {
    expect(Object.keys(row).sort()).toEqual(['mark', 'organizationId', 'rule', 'since']);
    // Nobody can find the person by hashing a list of addresses, even one who knows the salon.
    for (const text of [ANNA, `${row.organizationId}\n${ANNA}`]) {
      expect(row.mark).not.toBe(createHash('sha256').update(text).digest('hex'));
      expect(row.mark).not.toBe(createHmac('sha256', JWT_ACCESS_SECRET).update(text).digest('hex'));
    }
    expect(row.since.getTime() % DAY).toBe(0);
  }
});

it('says nothing and keeps nothing when there was no ban', async () => {
  for (const rule of ['salon', 'trusted', 'prepay']) {
    const { shown } = await banned(rule);
    expect(shown.banKept, rule).toBe(false);
  }
  expect(await ctx.prisma.bookingBan.count()).toBe(0);
});

it('a booking by phone only stays so after the deletion, for a guest and in the app', async () => {
  await banned();
  const guest = await book();
  expect(guest.status).toBe(403);
  expectError(guest.body, 'BOOKING_PHONE_ONLY');
  const app = await bookSignedIn(await signIn());
  expect(app.status).toBe(403);
  expectError(app.body, 'BOOKING_PHONE_ONLY');
  expect(await card()).toBeNull();

  // Another person, and the same person in another salon, book as usual.
  expect(await bans.find(salon.orgId, 'ewa@example.com')).toBeNull();
  expect(await bans.find(otherOrg, ANNA)).toBeNull();
});

it('the new card of the same e-mail has the ban and nothing else of the old one', async () => {
  const { id } = await banned('approval');
  const res = await book();
  expect(res.status).toBe(200);
  const visit = await ctx.prisma.appointment.findFirstOrThrow({ where: { status: 'confirmed' } });
  expect(visit.approvalRequestedAt).not.toBeNull();
  const fresh = (await card())!;
  expect(fresh.id).not.toBe(id);
  expect(fresh).toMatchObject({ guardRule: 'approval', note: null, tags: [] });
  expect(await ctx.prisma.bookingBan.count()).toBe(0);

  const seen = await ctx
    .http()
    .get(`${salon.base}/cancellation-guard/clients/${fresh.id}`)
    .set(salon.owner.auth)
    .expect(200);
  expect(seen.body).toMatchObject({ rule: 'approval', noShows: 0, changes: 0, history: [] });
  expect(JSON.stringify(seen.body)).not.toContain(id);
});

it('the salon lifts the ban on the card and it does not come back', async () => {
  await banned();
  await signIn();
  const made = (await addClient().expect(201)).body;
  expect((await card())!.guardRule).toBe('phone_only');
  expect((await book()).status).toBe(403);
  await setRule(made.id, 'salon');
  expect((await book()).status).toBe(200);
  expect(await ctx.prisma.bookingBan.count()).toBe(0);
  expect((await deleteAccount()).banKept).toBe(false);
  expect((await book()).status).toBe(200);
});

it('an account deleted again takes the ban along again', async () => {
  await banned('approval');
  expect((await book()).status).toBe(200);
  expect((await deleteAccount()).banKept).toBe(true);
  expect(await ctx.prisma.bookingBan.count()).toBe(1);
  // Registered anew and deleted without any card: still said, and the date is not moved.
  await ctx.prisma.bookingBan.updateMany({ data: { since: new Date('2026-06-01') } });
  expect((await deleteAccount()).banKept).toBe(true);
  expect((await ctx.prisma.bookingBan.findFirstOrThrow()).since).toEqual(new Date('2026-06-01'));
  await book();
  expect((await card())!.guardRule).toBe('approval');
});

it('an e-mail that was only typed neither uses nor shows the ban', async () => {
  await banned();
  // The salon types it for a new client: nobody has confirmed it.
  const made = (await addClient({ ...CARD, name: 'Nowa Klientka' }).expect(201)).body;
  expect((await card())!.guardRule).toBe('salon');
  await bookInSalon(ctx, salon, at(dayAhead(5), 10), CARD);
  expect((await card())!.guardRule).toBe('salon');
  // A code by SMS proves the phone, not the e-mail.
  const bySms = await book({ codeChannel: 'sms', phone: CARD.phone });
  expect(bySms.status).toBe(200);
  expect((await card())!.guardRule).toBe('salon');
  expect(await ctx.prisma.bookingBan.count()).toBe(1);

  // The e-mail is confirmed: the ban works and is on the card, where it can be lifted.
  expect((await book()).status).toBe(403);
  expect((await card())!).toMatchObject({ id: made.id, guardRule: 'phone_only' });
});

it('a card that the salon makes for a confirmed e-mail has the ban at once', async () => {
  await banned();
  await signIn();
  await bookInSalon(ctx, salon, at(dayAhead(5), 10), CARD);
  expect((await card())!.guardRule).toBe('phone_only');

  // Also when the e-mail is written on a card made without it.
  await deleteAccount();
  await signIn();
  const made = (await addClient({ name: 'Anna', phone: CARD.phone }).expect(201)).body;
  await ctx
    .http()
    .patch(`/v1/organizations/${salon.orgId}/customers/${made.id}`)
    .set(salon.owner.auth)
    .send({ version: made.version, email: ANNA })
    .expect(200);
  expect((await card())!.guardRule).toBe('phone_only');
});

it("the salon's own decision on a card is newer than the mark", async () => {
  await banned();
  const made = (await addClient().expect(201)).body;
  await setRule(made.id, 'trusted');
  expect(await ctx.prisma.bookingBan.count()).toBe(0);
  expect((await book()).status).toBe(200);
  expect((await card())!.guardRule).toBe('trusted');
});

it('is forgotten after 24 months', async () => {
  await banned();
  const { since } = await ctx.prisma.bookingBan.findFirstOrThrow();
  const later = (months: number, days: number) => {
    const day = new Date(since);
    day.setUTCMonth(day.getUTCMonth() + months);
    return new Date(+day + days * DAY);
  };
  expect(await bans.deleteExpired(later(24, -1))).toBe(0);
  // Past its time it does not work even before the clean-up.
  const old = new Date();
  old.setUTCMonth(old.getUTCMonth() - 24);
  await ctx.prisma.bookingBan.updateMany({ data: { since: old } });
  expect((await preview(await signIn())).banKept).toBe(false);
  expect((await book()).status).toBe(200);
  expect((await card())!.guardRule).toBe('salon');
  expect(await bans.deleteExpired()).toBe(1);
});

it('goes when the salon itself erases the client', async () => {
  await banned();
  const made = (await addClient().expect(201)).body;
  await ctx
    .http()
    .post(`/v1/organizations/${salon.orgId}/customers/${made.id}/anonymize`)
    .set(salon.owner.auth)
    .send({ version: made.version })
    .expect(200);
  expect(await ctx.prisma.bookingBan.count()).toBe(0);

  // And an erasure by the salon leaves none.
  const again = (await addClient().expect(201)).body;
  await setRule(again.id, 'phone_only');
  await ctx
    .http()
    .post(`/v1/organizations/${salon.orgId}/customers/${again.id}/anonymize`)
    .set(salon.owner.auth)
    .send({ version: (await card())!.version })
    .expect(200);
  expect(await ctx.prisma.bookingBan.count()).toBe(0);
});

it("is named in the client's own data and in nobody else's", async () => {
  await banned();
  await ctx.prisma.bookingBan.updateMany({ data: { since: new Date('2026-12-31') } });
  const data = async (email: string) =>
    (
      await ctx
        .http()
        .get('/v1/client/export')
        .set(await signIn(email))
        .expect(200)
    ).body;
  const { name } = await ctx.prisma.organization.findUniqueOrThrow({ where: { id: salon.orgId } });
  expect((await data(ANNA)).bookingBans).toEqual([
    { company: name, rule: 'phone_only', since: '2026-12-31', until: '2028-12-31' },
  ]);
  expect((await data('ewa@example.com')).bookingBans).toEqual([]);
});

it('with another server key the old marks match nobody', async () => {
  await banned();
  const other = new BookingBansService(ctx.prisma, {
    ...ctx.app.get<AppConfig>(APP_CONFIG),
    JWT_ACCESS_SECRET: 'another-secret-of-at-least-32-characters',
  });
  expect(await bans.find(salon.orgId, ` ${ANNA.toUpperCase()} `)).not.toBeNull();
  expect(await other.find(salon.orgId, ANNA)).toBeNull();
});
