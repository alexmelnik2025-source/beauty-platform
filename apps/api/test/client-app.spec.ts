import type { Response } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { timesFor } from '../src/booking/appointment-writer';
import { OutboxService } from '../src/booking/outbox.service';
import type { ClientAppointmentResponse } from '../src/client/client.responses';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  LEGAL_TEXTS,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

const TZ = 'Europe/Warsaw';
const ANNA = 'anna.client@example.com';
const BOB = 'bob.client@example.com';

interface Salon {
  owner: SignedInUser;
  locationId: string;
  base: string;
  slug: string;
  serviceId: string;
  staffId: string;
}

let ctx: TestContext;
let first: Salon;
let second: Salon;
let day: string;

const at = (date: string, hh: number, mm = 0): string =>
  new Date(zonedToInstant(date, hh * 60 + mm, TZ)).toISOString();

async function setupSalon(ownerEmail: string, orgName: string): Promise<Salon> {
  const owner = await signUp(ctx, ownerEmail);
  const { orgId, locationId, slug } = await createOrgWithLocation(ctx, owner, orgName);
  const base = `/v1/organizations/${orgId}/locations/${locationId}`;
  const service = await ctx
    .http()
    .post(`${base}/services`)
    .set(owner.auth)
    .send({ name: 'Strzyżenie', durationMinutes: 45, bufferMinutes: 15, priceGrosze: 8000 })
    .expect(201);
  const staff = await ctx
    .http()
    .post(`${base}/staff`)
    .set(owner.auth)
    .send({ displayName: 'Kasia', serviceIds: [service.body.id] })
    .expect(201);
  await ctx
    .http()
    .put(`${base}/staff/${staff.body.id}/working-hours`)
    .set(owner.auth)
    .send({
      days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
        weekday,
        intervals: [{ start: '09:00', end: '18:00' }],
      })),
    })
    .expect(200);
  const loc = await ctx.http().get(base).set(owner.auth).expect(200);
  await ctx
    .http()
    .patch(base)
    .set(owner.auth)
    .send({ version: loc.body.version, onlineBookingEnabled: true, ...LEGAL_TEXTS })
    .expect(200);
  return {
    owner,
    locationId,
    base,
    slug,
    serviceId: service.body.id,
    staffId: staff.body.id,
  };
}

function lastCode(email: string): string {
  const match = ctx.mail.lastTo(email)?.text.match(/\b(\d{6})\b/);
  if (!match?.[1]) throw new Error(`no code sent to ${email}`);
  return match[1];
}

/** Books online in `salon` as the client with `email`; returns the confirm response. */
async function bookOnline(salon: Salon, start: string, email = ANNA, signIn?: boolean) {
  const hold = await ctx
    .http()
    .post(`/v1/public/locations/${salon.slug}/holds`)
    .send({ serviceId: salon.serviceId, staffId: salon.staffId, start })
    .expect(201);
  await ctx
    .http()
    .post(`/v1/public/holds/${hold.body.holdId}/code`)
    .send({
      holdToken: hold.body.holdToken,
      name: 'Anna Kowalska',
      phone: '+48600100200',
      email,
      locale: 'pl',
      acceptTerms: true,
    })
    .expect(202);
  return ctx
    .http()
    .post(`/v1/public/holds/${hold.body.holdId}/confirm`)
    .send({
      holdToken: hold.body.holdToken,
      code: lastCode(email),
      ...(signIn === undefined ? {} : { signIn }),
    })
    .expect(200);
}

/** Books online in `salon` as the client with `email`; returns the appointment id. */
async function book(salon: Salon, start: string, email = ANNA): Promise<string> {
  const confirmed = await bookOnline(salon, start, email);
  return confirmed.body.appointment.id as string;
}

const requestCode = (email: string, locale = 'pl') =>
  ctx.http().post('/v1/client/auth/code').send({ email, locale });

const verify = (email: string, code: string, clientType: 'web' | 'mobile' = 'mobile') =>
  ctx.http().post('/v1/client/auth/verify').send({ email, code, clientType });

/** Signs in through the app (mobile) and returns the auth header. */
async function signIn(email: string): Promise<{ Authorization: string }> {
  await requestCode(email).expect(202);
  const res = await verify(email, lastCode(email)).expect(200);
  return { Authorization: `Bearer ${res.body.token}` };
}

async function listVisits(
  auth: { Authorization: string },
  scope: 'upcoming' | 'past',
): Promise<ClientAppointmentResponse[]> {
  const res = await ctx
    .http()
    .get('/v1/client/appointments')
    .query({ scope })
    .set(auth)
    .expect(200);
  return res.body.items;
}

// Hold the row until the HTTP requests are queued in the intended order.
async function waitingFor(table: string, count: number) {
  const waiting = () => ctx.prisma.$queryRaw<unknown[]>`
    SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
      AND wait_event_type = 'Lock' AND query LIKE ${'%' + table + '%'}`;
  await expect.poll(waiting, { timeout: 3000 }).toHaveLength(count);
}

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  first = await setupSalon('owner1@example.com', 'Barber One');
  second = await setupSalon('owner2@example.com', 'Barber Two');
  day = addDays(localToday(Date.now(), TZ), 3);
});

describe('client app: sign in with an email code', () => {
  it('emails a code in the chosen language and signs in on mobile', async () => {
    await requestCode('Anna.Client@Example.com', 'uk').expect(202);
    const email = ctx.mail.lastTo(ANNA);
    expect(email?.subject).toBe('Код входу до ваших візитів');
    expect(email?.text).toMatch(/Код: \d{6}/);

    const res = await verify(ANNA, lastCode(ANNA)).expect(200);
    expect(res.body.person).toMatchObject({ email: ANNA });
    expect(res.body.token).toEqual(expect.any(String));
    expect(res.headers['set-cookie']).toBeUndefined();

    const me = await ctx
      .http()
      .get('/v1/client/me')
      .set({ Authorization: `Bearer ${res.body.token}` })
      .expect(200);
    expect(me.body.email).toBe(ANNA);
    // Only the hash of the session token is stored.
    const sessions = await ctx.prisma.clientSession.findMany();
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.tokenHash).not.toBe(res.body.token);
  });

  it('the booking form fills in the name and phone of the latest salon card (task 180d)', async () => {
    const auth = await signIn(ANNA);
    const empty = await ctx.http().get('/v1/client/me/contact').set(auth).expect(200);
    expect(empty.body).toEqual({ email: ANNA, name: null, phone: null });

    await book(first, at(day, 10));
    // A later card in another salon wins; an anonymized card never shows.
    await ctx.prisma.customer.updateMany({
      where: { email: ANNA },
      data: { name: 'Anna K.', phone: '+48600999888' },
    });
    const res = await ctx.http().get('/v1/client/me/contact').set(auth).expect(200);
    expect(res.body).toEqual({ email: ANNA, name: 'Anna K.', phone: '+48600999888' });
    await ctx.prisma.customer.updateMany({
      where: { email: ANNA },
      data: { anonymizedAt: new Date() },
    });
    const gone = await ctx.http().get('/v1/client/me/contact').set(auth).expect(200);
    expect(gone.body).toEqual({ email: ANNA, name: null, phone: null });
    // Bob's card is not Anna's.
    await book(second, at(day, 11), BOB);
    const bob = await ctx.http().get('/v1/client/me/contact').set(auth).expect(200);
    expect(bob.body.name).toBeNull();
    await ctx.http().get('/v1/client/me/contact').expect(401);
  });

  it('answers the same for an address without visits (no account probing)', async () => {
    const res = await requestCode('nobody@example.com').expect(202);
    expect(res.body.codeExpiresAt).toEqual(expect.any(String));
    expect(ctx.mail.lastTo('nobody@example.com')).toBeDefined();
  });

  it('web: the session is an httpOnly cookie limited to the client API', async () => {
    await requestCode(ANNA).expect(202);
    const res = await verify(ANNA, lastCode(ANNA), 'web').expect(200);
    expect(res.body.token).toBeUndefined();
    const cookie = String(res.headers['set-cookie']);
    expect(cookie).toMatch(/^bp_client=/);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Path=\/v1\/client/);
    expect(cookie).toMatch(/SameSite=Strict/);

    const pair = cookie.split(';')[0]!;
    await ctx.http().get('/v1/client/me').set('Cookie', pair).expect(200);
    await ctx.http().post('/v1/client/auth/logout').set('Cookie', pair).expect(204);
    await ctx.http().get('/v1/client/me').set('Cookie', pair).expect(401);
  });

  it('rejects wrong, reused, expired and brute-forced codes', async () => {
    await verify(ANNA, '123456')
      .expect(400)
      .expect((r) => expectError(r.body, 'CODE_NOT_SENT'));

    await requestCode(ANNA).expect(202);
    const code = lastCode(ANNA);
    const wrong = code === '000000' ? '000001' : '000000';
    const res = await verify(ANNA, wrong).expect(400);
    expectError(res.body, 'INVALID_CODE');

    await verify(ANNA, code).expect(200);
    // Single use.
    await verify(ANNA, code)
      .expect(400)
      .expect((r) => expectError(r.body, 'CODE_NOT_SENT'));

    await requestCode(ANNA).expect(202);
    for (let i = 0; i < 5; i++) await verify(ANNA, wrong).expect(400);
    await verify(ANNA, lastCode(ANNA))
      .expect(429)
      .expect((r) => expectError(r.body, 'TOO_MANY_ATTEMPTS'));

    // A new code starts over; an expired one is refused.
    await requestCode(ANNA).expect(202);
    await ctx.prisma.clientLoginCode.updateMany({ data: { expiresAt: new Date(Date.now() - 1) } });
    await verify(ANNA, lastCode(ANNA))
      .expect(410)
      .expect((r) => expectError(r.body, 'CODE_EXPIRED'));
  });

  it('limits codes per address', async () => {
    for (let i = 0; i < 5; i++) await requestCode(ANNA).expect(202);
    await requestCode(ANNA)
      .expect(429)
      .expect((r) => expectError(r.body, 'RATE_LIMITED'));
  });

  it('needs a client session; a salon access token is not one', async () => {
    await ctx.http().get('/v1/client/appointments').expect(401);
    await ctx.http().get('/v1/client/appointments').set(first.owner.auth).expect(401);
    await ctx
      .http()
      .get('/v1/client/appointments')
      .set({ Authorization: 'Bearer not-a-real-token-at-all-000000' })
      .expect(401);
  });

  it('signing out on one phone leaves the other phone signed in', async () => {
    const phone = await signIn(ANNA);
    const other = await signIn(ANNA);
    await ctx.http().post('/v1/client/auth/logout').set(phone).expect(204);
    await ctx.http().get('/v1/client/me').set(phone).expect(401);
    const me = await ctx.http().get('/v1/client/me').set(other).expect(200);
    expect(me.body.email).toBe(ANNA);
  });

  it('E039: a background request touching a session during logout gets 401', async () => {
    const phone = await signIn(ANNA);
    const other = await signIn(ANNA);
    let logout!: Promise<Response>;
    let background!: Promise<Response>;
    await ctx.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM client_session FOR UPDATE`;
      logout = ctx
        .http()
        .post('/v1/client/auth/logout')
        .set(phone)
        .then((r) => r);
      await waitingFor('client_session', 1);
      // The next request crosses the hourly lastUsedAt boundary while DELETE waits.
      vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 2 * 3_600_000 });
      try {
        background = ctx
          .http()
          .get('/v1/client/me')
          .set(phone)
          .then((r) => r);
        await waitingFor('client_session', 2);
      } finally {
        vi.useRealTimers();
      }
    });
    expect((await logout).status).toBe(204);
    expect((await background).status).toBe(401);
    await ctx.http().get('/v1/client/me').set(other).expect(200);
  });

  it('E039: two phones save complete preference pairs in database write order', async () => {
    const a = await signIn(ANNA);
    const b = await signIn(ANNA);
    const firstEdit = { locale: 'uk', receiveVisitSummary: false };
    const lastEdit = { locale: 'en', receiveVisitSummary: true };
    let earlier!: Promise<Response>;
    let later!: Promise<Response>;
    await ctx.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM person FOR UPDATE`;
      earlier = ctx
        .http()
        .patch('/v1/client/me')
        .set(a)
        .send(firstEdit)
        .then((r) => r);
      await waitingFor('person', 1);
      later = ctx
        .http()
        .patch('/v1/client/me')
        .set(b)
        .send(lastEdit)
        .then((r) => r);
      await waitingFor('person', 2);
    });
    expect((await earlier).body).toMatchObject(firstEdit);
    expect((await later).body).toMatchObject(lastEdit);
    expect((await ctx.http().get('/v1/client/me').set(a).expect(200)).body).toMatchObject(lastEdit);
  });

  it('E039: activity leaves the 90-day expiry fixed and a new sign-in has its own term', async () => {
    const now = Date.now();
    const term = 90 * 86_400_000;
    vi.useFakeTimers({ toFake: ['Date'], now });
    try {
      const phone = await signIn(ANNA);
      const session = await ctx.prisma.clientSession.findFirstOrThrow();
      expect(session.expiresAt.getTime()).toBe(now + term);
      vi.setSystemTime(now + term - 1);
      await ctx.http().get('/v1/client/me').set(phone).expect(200);
      const touched = await ctx.prisma.clientSession.findUniqueOrThrow({
        where: { id: session.id },
      });
      expect(touched.lastUsedAt.getTime()).toBe(now + term - 1);
      expect(touched.expiresAt).toEqual(session.expiresAt);
      const renewed = await signIn(ANNA);
      vi.setSystemTime(now + term);
      await ctx.http().get('/v1/client/me').set(phone).expect(401);
      await ctx.http().get('/v1/client/me').set(renewed).expect(200);
    } finally {
      vi.useRealTimers();
    }
  });

  it('expired sessions do not work', async () => {
    const auth = await signIn(ANNA);
    await ctx.prisma.clientSession.updateMany({ data: { expiresAt: new Date(Date.now() - 1) } });
    await ctx.http().get('/v1/client/me').set(auth).expect(401);
  });

  it('changes the language of the client', async () => {
    const auth = await signIn(ANNA);
    const res = await ctx
      .http()
      .patch('/v1/client/me')
      .set(auth)
      .send({ locale: 'ru' })
      .expect(200);
    expect(res.body.locale).toBe('ru');
  });
});

describe('client app: my visits in all salons', () => {
  it('E039: sorts by instant and moves a visit to history at its end across local midnight', async () => {
    const auth = await signIn(ANNA);
    const tokyo = await book(first, at(day, 10));
    const utc = await book(second, at(day, 11));
    const midnight = Date.parse(`${day}T15:00:00Z`);
    for (const [id, timezone, salon, offset] of [
      [tokyo, 'Asia/Tokyo', first, 0],
      [utc, 'UTC', second, 60],
    ] as const) {
      await ctx.prisma.location.update({ where: { id: salon.locationId }, data: { timezone } });
      await ctx.prisma.appointment.update({
        where: { id },
        data: timesFor(midnight + offset * 60_000, { durationMinutes: 45, bufferMinutes: 15 }),
      });
    }
    vi.useFakeTimers({ toFake: ['Date'], now: midnight - 1 });
    try {
      expect(await listVisits(auth, 'upcoming')).toMatchObject([
        { id: tokyo, date: addDays(day, 1), time: '00:00' },
        { id: utc, date: day, time: '16:00' },
      ]);
      vi.setSystemTime(midnight + 45 * 60_000);
      expect(await listVisits(auth, 'upcoming')).toMatchObject([{ id: utc }]);
      expect(await listVisits(auth, 'past')).toMatchObject([{ id: tokyo }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('E039: visits at the same instant keep their order when a new one enters the latest 50', async () => {
    const salons = [
      first,
      second,
      await setupSalon('third@example.com', 'Third'),
      await setupSalon('fourth@example.com', 'Fourth'),
    ];
    const auth = await signIn(ANNA);
    const duration = { durationMinutes: 45, bufferMinutes: 15 };
    const rows = [];
    for (const salon of salons) {
      const { locationId, serviceId, staffId } = salon;
      const id = await book(salon, at(day, 10));
      const { customerId } = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id } });
      for (let i = 1; i < 150; i++) {
        rows.push({
          locationId,
          serviceId,
          staffId,
          customerId,
          ...duration,
          priceGrosze: 8000,
          status: 'confirmed' as const,
          source: 'manual' as const,
          ...timesFor(Date.parse(at(addDays(day, i), 10)), duration),
        });
      }
    }
    await ctx.prisma.appointment.createMany({ data: rows });
    const ids = async (scope: 'upcoming' | 'past') =>
      (await listVisits(auth, scope)).map((a) => a.id);
    const upcoming = await ids('upcoming');
    expect(new Set(upcoming).size).toBe(600);
    expect(upcoming).toHaveLength(600);
    const inserted = await ctx.prisma.appointment.create({
      data: { ...rows[0]!, ...timesFor(Date.parse(at(day, 9)), duration) },
    });
    expect(await ids('upcoming')).toEqual([inserted.id, ...upcoming]);
    await ctx.prisma.appointment.updateMany({
      data: { status: 'cancelled', cancelledBy: 'salon' },
    });
    const before = await ids('past');
    expect(before).toHaveLength(50);
    const newest = await ctx.prisma.appointment.create({
      data: {
        ...rows[0]!,
        ...timesFor(Date.parse(at(addDays(day, 150), 10)), duration),
        status: 'cancelled',
        cancelledBy: 'salon',
      },
    });
    expect(await ids('past')).toEqual([newest.id, ...before.slice(0, 49)]);
  }, 15000);

  it('E039: reads the current card when erasure commits before the visit lookup', async () => {
    const auth = await signIn(ANNA);
    const id = await book(first, at(day, 10));
    await ctx.prisma.appointment.update({ where: { id }, data: { status: 'cancelled' } });
    let result!: Promise<Response>;
    await ctx.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`LOCK TABLE appointment IN ACCESS EXCLUSIVE MODE`;
      result = ctx
        .http()
        .get(`/v1/client/appointments/${id}`)
        .set(auth)
        .then((r) => r);
      await waitingFor('appointment', 1);
      await tx.customer.updateMany({
        where: { email: ANNA },
        data: { email: null, anonymizedAt: new Date() },
      });
    });
    expect((await result).status).toBe(404);
  });

  it('E039: an erased card cannot contribute visits even if its old email remains', async () => {
    const auth = await signIn(ANNA);
    const active = await book(first, at(day, 10));
    const erased = await book(second, at(day, 11));
    await ctx.prisma.appointment.update({
      where: { id: erased },
      data: { status: 'completed', paidAt: new Date() },
    });
    await ctx.prisma.customer.updateMany({
      where: { appointments: { some: { id: erased } } },
      data: { anonymizedAt: new Date() },
    });
    const url = '/v1/client/appointments';
    await ctx.http().get(`${url}/${active}`).set(auth).expect(200);
    await ctx.http().get(`${url}/${erased}`).set(auth).expect(404);
    await ctx.http().post(`${url}/${erased}/cancel`).set(auth).send({}).expect(404);
    await ctx
      .http()
      .post(`${url}/${erased}/reschedule`)
      .set(auth)
      .send({ start: at(day, 14) })
      .expect(404);
    expect(await listVisits(auth, 'past')).toEqual([]);
    expect(
      (await ctx.http().get('/v1/client/me/summary').set(auth).expect(200)).body,
    ).toMatchObject({
      completed: 0,
      salons: 0,
      spent: [],
    });
  });

  it('E039: rejects changes to another client’s booking in the second salon without writing', async () => {
    await book(first, at(day, 10));
    const id = await book(second, at(day, 11), BOB);
    const auth = await signIn(ANNA);
    const read = () =>
      ctx.prisma.appointment.findUniqueOrThrow({ where: { id }, include: { events: true } });
    const original = await read();
    const url = `/v1/client/appointments/${id}`;
    await ctx.http().post(`${url}/cancel`).set(auth).send({}).expect(404);
    await ctx
      .http()
      .post(`${url}/reschedule`)
      .set(auth)
      .send({ start: at(day, 14) })
      .expect(404);
    expect(await read()).toEqual(original);
  });

  it('lists upcoming visits from every salon, soonest first, only my own', async () => {
    const later = await book(first, at(day, 15));
    const sooner = await book(second, at(day, 10));
    await book(first, at(day, 11), BOB);
    // An unconfirmed hold is never shown.
    await ctx
      .http()
      .post(`/v1/public/locations/${first.slug}/holds`)
      .send({ serviceId: first.serviceId, staffId: first.staffId, start: at(day, 13) })
      .expect(201);

    const auth = await signIn(ANNA);
    const res = await ctx.http().get('/v1/client/appointments').set(auth).expect(200);
    expect(res.body.items.map((a: { id: string }) => a.id)).toEqual([sooner, later]);
    const item = res.body.items[1];
    expect(item).toMatchObject({
      status: 'confirmed',
      time: '15:00',
      canChange: true,
      service: { name: 'Strzyżenie', priceGrosze: 8000 },
      staff: { displayName: 'Kasia' },
      salon: { slug: first.slug, city: 'Warszawa' },
      bookAgain: { slug: first.slug, serviceId: first.serviceId, staffId: first.staffId },
    });
    // Nothing the salon keeps for itself (the client's own wishes note is theirs to see).
    for (const item of res.body.items) {
      expect(Object.keys(item)).not.toContain('note');
      expect(item.wishes).toEqual({ mood: null, drink: null, note: null });
    }
    expect(JSON.stringify(res.body)).not.toMatch(/tags|phone":"\+48600/);

    const bob = await signIn(BOB);
    const bobs = await ctx.http().get('/v1/client/appointments').set(bob).expect(200);
    expect(bobs.body.items).toHaveLength(1);
  });

  it('includes visits the salon entered with the same email', async () => {
    const created = await ctx
      .http()
      .post(`${first.base}/appointments`)
      .set(first.owner.auth)
      .send({
        serviceId: first.serviceId,
        staffId: first.staffId,
        start: at(day, 12),
        customer: { name: 'Anna Kowalska', phone: '+48600100200', email: ANNA },
      });
    expect(created.status).toBe(201);
    const auth = await signIn(ANNA);
    const res = await ctx.http().get('/v1/client/appointments').set(auth).expect(200);
    expect(res.body.items.map((a: { id: string }) => a.id)).toEqual([created.body.id]);
  });

  it('someone else’s visit looks like a missing one', async () => {
    const bobs = await book(first, at(day, 11), BOB);
    const auth = await signIn(ANNA);
    await ctx.http().get(`/v1/client/appointments/${bobs}`).set(auth).expect(404);
    await ctx.http().post(`/v1/client/appointments/${bobs}/cancel`).set(auth).send({}).expect(404);
    await ctx.http().get('/v1/client/appointments/not-a-uuid').set(auth).expect(404);
  });

  it('task 616: a mangled cookie is "not signed in", not a 500', async () => {
    for (const cookie of ['bp_client=%', 'bp_client=%E0%A4%A', 'bp_client=']) {
      await ctx.http().get('/v1/client/appointments').set('Cookie', cookie).expect(401);
    }
  });

  it('task 616: a retried request is matched to the client, not to the shared address', async () => {
    const annas = await book(first, at(day, 10));
    const bobs = await book(first, at(day, 11), BOB);
    const anna = await signIn(ANNA);
    const bob = await signIn(BOB);
    const cancel = (id: string, auth: { Authorization: string }) =>
      ctx
        .http()
        .post(`/v1/client/appointments/${id}/cancel`)
        .set(auth)
        .set('Idempotency-Key', 'same-key-from-two-phones')
        .send({});
    // Both come from the same test address with the same key and body on the same path shape:
    // each gets their own answer, Bob never sees Anna's visit.
    await cancel(annas, anna).expect(200);
    await cancel(bobs, bob).expect(200);
    const retry = await cancel(annas, anna).expect(200);
    expect(retry.body.id).toBe(annas);
    const scopes = (await ctx.prisma.idempotencyKey.findMany()).map((k) => k.scope);
    expect(scopes).toHaveLength(2);
    expect(scopes.every((s) => s.startsWith('client:'))).toBe(true);
  });

  it('cancels until the salon deadline; the visit moves to past', async () => {
    const id = await book(first, at(day, 10));
    const auth = await signIn(ANNA);
    const res = await ctx
      .http()
      .post(`/v1/client/appointments/${id}/cancel`)
      .set(auth)
      .send({ reason: 'Choroba' })
      .expect(200);
    expect(res.body).toMatchObject({ id, status: 'cancelled', canChange: false });

    const upcoming = await ctx.http().get('/v1/client/appointments').set(auth).expect(200);
    expect(upcoming.body.items).toHaveLength(0);
    const past = await ctx
      .http()
      .get('/v1/client/appointments')
      .query({ scope: 'past' })
      .set(auth)
      .expect(200);
    expect(past.body.items.map((a: { id: string }) => a.id)).toEqual([id]);

    const appointment = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id } });
    expect(appointment).toMatchObject({ cancelledBy: 'customer', cancelReason: 'Choroba' });
    const kinds = (await ctx.prisma.notificationOutbox.findMany()).map((r) => r.type);
    expect(kinds).toEqual(expect.arrayContaining(['client_cancelled', 'salon_client_cancelled']));
  });

  it('refuses changes after the deadline', async () => {
    const id = await book(first, at(day, 10));
    await ctx.prisma.location.update({
      where: { id: first.locationId },
      data: { clientCancelDeadlineMinutes: 10 * 24 * 60 },
    });
    const auth = await signIn(ANNA);
    const detail = await ctx.http().get(`/v1/client/appointments/${id}`).set(auth).expect(200);
    expect(detail.body.canChange).toBe(false);
    await ctx
      .http()
      .post(`/v1/client/appointments/${id}/cancel`)
      .set(auth)
      .send({})
      .expect(409)
      .expect((r) => expectError(r.body, 'TOO_LATE_TO_CHANGE'));
    await ctx
      .http()
      .post(`/v1/client/appointments/${id}/reschedule`)
      .set(auth)
      .send({ start: at(day, 14) })
      .expect(409);
  });

  it('reschedules to another free time', async () => {
    const id = await book(first, at(day, 10));
    const auth = await signIn(ANNA);
    const res = await ctx
      .http()
      .post(`/v1/client/appointments/${id}/reschedule`)
      .set(auth)
      .send({ start: at(day, 14) })
      .expect(200);
    expect(res.body).toMatchObject({ id, time: '14:00', status: 'confirmed' });
    expect(await ctx.prisma.notificationOutbox.count({ where: { type: 'client_changed' } })).toBe(
      0,
    );
    const events = await ctx.prisma.appointmentEvent.findMany({ where: { appointmentId: id } });
    expect(events.map((e) => e.type)).toContain('rescheduled');
  });

  it('the client changes the visit wishes in the app; only on own visits (task 80)', async () => {
    const id = await book(first, at(day, 10));
    const bobsVisit = await book(first, at(day, 12), BOB);
    const auth = await signIn(ANNA);
    const res = await ctx
      .http()
      .put(`/v1/client/appointments/${id}/wishes`)
      .set(auth)
      .send({ mood: 'chat', note: 'Krótko po bokach' })
      .expect(200);
    expect(res.body.wishes).toEqual({ mood: 'chat', drink: null, note: 'Krótko po bokach' });
    expect(res.body.canChangeWishes).toBe(true);
    await ctx
      .http()
      .put(`/v1/client/appointments/${bobsVisit}/wishes`)
      .set(auth)
      .send({ mood: 'quiet' })
      .expect(404);
    await ctx.http().put(`/v1/client/appointments/${id}/wishes`).send({}).expect(401);
  });

  it('"book again" disappears when the salon stops taking the service online', async () => {
    const id = await book(first, at(day, 10));
    await ctx.prisma.service.update({ where: { id: first.serviceId }, data: { active: false } });
    const auth = await signIn(ANNA);
    const res = await ctx.http().get(`/v1/client/appointments/${id}`).set(auth).expect(200);
    expect(res.body.bookAgain).toBeNull();
  });

  it('"Twoje wizyty": visits that took place and what the paid ones cost, only my own (task 292)', async () => {
    const auth = await signIn(ANNA);
    const empty = await ctx.http().get('/v1/client/me/summary').set(auth).expect(200);
    expect(empty.body).toEqual({ completed: 0, salons: 0, firstVisitAt: null, spent: [] });

    const a = await book(first, at(day, 10));
    const b = await book(first, at(day, 12));
    const c = await book(second, at(day, 11));
    const cancelled = await book(first, at(day, 14));
    await book(first, at(day, 16), BOB);
    await ctx.prisma.location.update({
      where: { id: second.locationId },
      data: { currency: 'EUR' },
    });
    await ctx.prisma.appointment.updateMany({
      where: { id: { in: [a, b, c] } },
      data: { status: 'completed' },
    });
    // Five bookings — the most one address may hold at once. Paid: a with a coupon (−10 zł), c in
    // euro; b is not paid yet. A paid visit that was cancelled afterwards does not count; Bob's
    // visit is not Anna's.
    await ctx.prisma.appointment.update({
      where: { id: a },
      data: { paidAt: new Date(), discountGrosze: 1000 },
    });
    await ctx.prisma.appointment.updateMany({
      where: { id: { in: [c, cancelled] } },
      data: { paidAt: new Date() },
    });
    await ctx.prisma.appointment.update({
      where: { id: cancelled },
      data: { status: 'cancelled', cancelledBy: 'customer' },
    });
    await ctx.prisma.appointment.updateMany({
      where: { customer: { email: BOB } },
      data: { status: 'completed', paidAt: new Date() },
    });

    const res = await ctx.http().get('/v1/client/me/summary').set(auth).expect(200);
    expect(res.body).toEqual({
      completed: 3,
      salons: 2,
      firstVisitAt: at(day, 10),
      spent: [
        { currency: 'EUR', amountGrosze: 8000, visits: 1 },
        { currency: 'PLN', amountGrosze: 7000, visits: 1 },
      ],
    });
    await ctx.http().get('/v1/client/me/summary').expect(401);
  });
});

describe('client app: signed in right after booking online', () => {
  it('signIn=true sets the client session cookie; the new visit is already in "My visits"', async () => {
    const res = await bookOnline(first, at(day, 10), ANNA, true);
    expect(res.body.signedIn).toBe(true);
    // QA 30.11 (B11): the booking made Anna's account ("Masz teraz konto").
    expect(res.body.accountCreated).toBe(true);
    expect(res.body.manageToken).toEqual(expect.any(String));
    const cookie = String(res.headers['set-cookie']);
    // The session token is never in the body.
    expect(JSON.stringify(res.body)).not.toContain(
      cookie.split(';')[0]!.slice('bp_client='.length),
    );
    expect(cookie).toMatch(/^bp_client=/);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Path=\/v1\/client/);
    expect(cookie).toMatch(/SameSite=Strict/);

    const pair = cookie.split(';')[0]!;
    const me = await ctx.http().get('/v1/client/me').set('Cookie', pair).expect(200);
    expect(me.body).toMatchObject({ email: ANNA, locale: 'pl' });
    const list = await ctx
      .http()
      .get('/v1/client/appointments?scope=upcoming')
      .set('Cookie', pair)
      .expect(200);
    expect(list.body.items.map((a: { id: string }) => a.id)).toEqual([res.body.appointment.id]);

    // Only the hash is stored; the session is a web session.
    const sessions = await ctx.prisma.clientSession.findMany();
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.clientType).toBe('web');
    expect(cookie).not.toContain(sessions[0]!.tokenHash);
  });

  it('without signIn nothing changes: no cookie, no session', async () => {
    const res = await bookOnline(first, at(day, 10));
    expect(res.body.signedIn).toBe(false);
    expect(res.body.accountCreated).toBe(false);
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(await ctx.prisma.clientSession.count()).toBe(0);
    expect(await ctx.prisma.person.count()).toBe(0);
  });

  it('a later booking with the same email reuses the person; the session sees both salons', async () => {
    await book(second, at(day, 12));
    const res = await bookOnline(first, at(day, 10), ANNA, true);
    const pair = String(res.headers['set-cookie']).split(';')[0]!;
    const list = await ctx
      .http()
      .get('/v1/client/appointments?scope=upcoming')
      .set('Cookie', pair)
      .expect(200);
    expect(list.body.items).toHaveLength(2);
    expect(await ctx.prisma.person.count()).toBe(1);
    // QA 30.11 (B11): the account was there already — not "new" again.
    const again = await bookOnline(first, at(day, 14), ANNA, true);
    expect(again.body).toMatchObject({ signedIn: true, accountCreated: false });
    expect(await ctx.prisma.person.count()).toBe(1);
  });

  it('a retried confirm (same Idempotency-Key) does not create a second session', async () => {
    const hold = await ctx
      .http()
      .post(`/v1/public/locations/${first.slug}/holds`)
      .send({ serviceId: first.serviceId, staffId: first.staffId, start: at(day, 10) })
      .expect(201);
    await ctx
      .http()
      .post(`/v1/public/holds/${hold.body.holdId}/code`)
      .send({
        holdToken: hold.body.holdToken,
        name: 'Anna Kowalska',
        phone: '+48600100200',
        email: ANNA,
        locale: 'pl',
        acceptTerms: true,
      })
      .expect(202);
    const body = { holdToken: hold.body.holdToken, code: lastCode(ANNA), signIn: true };
    const confirm = () =>
      ctx
        .http()
        .post(`/v1/public/holds/${hold.body.holdId}/confirm`)
        .set('Idempotency-Key', 'confirm-retry-0001')
        .send(body)
        .expect(200);
    const res = await confirm();
    const token = String(res.headers['set-cookie']).split(';')[0]!.slice('bp_client='.length);
    const retry = await confirm();
    expect(retry.body.appointment.id).toBe(res.body.appointment.id);
    expect(await ctx.prisma.clientSession.count()).toBe(1);
    // The stored response has no session token in it.
    const stored = await ctx.prisma.idempotencyKey.findMany();
    expect(stored.length).toBeGreaterThan(0);
    expect(JSON.stringify(stored)).not.toContain(token);
  });

  it('a wrong code signs nobody in', async () => {
    const hold = await ctx
      .http()
      .post(`/v1/public/locations/${first.slug}/holds`)
      .send({ serviceId: first.serviceId, staffId: first.staffId, start: at(day, 10) })
      .expect(201);
    await ctx
      .http()
      .post(`/v1/public/holds/${hold.body.holdId}/code`)
      .send({
        holdToken: hold.body.holdToken,
        name: 'Anna Kowalska',
        phone: '+48600100200',
        email: ANNA,
        locale: 'pl',
        acceptTerms: true,
      })
      .expect(202);
    const wrong = lastCode(ANNA) === '000000' ? '111111' : '000000';
    const res = await ctx
      .http()
      .post(`/v1/public/holds/${hold.body.holdId}/confirm`)
      .send({ holdToken: hold.body.holdToken, code: wrong, signIn: true })
      .expect(400);
    expectError(res.body, 'INVALID_CODE');
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(await ctx.prisma.clientSession.count()).toBe(0);
  });
});

describe('client app: a signed-in client books without a code (task 180e)', () => {
  const hold = async (salon: Salon, start: string) =>
    (
      await ctx
        .http()
        .post(`/v1/public/locations/${salon.slug}/holds`)
        .send({ serviceId: salon.serviceId, staffId: salon.staffId, start })
        .expect(201)
    ).body as { holdId: string; holdToken: string };
  const details = {
    name: 'Anna Kowalska',
    phone: '+48600100200',
    locale: 'pl',
    acceptTerms: true,
  };

  it('E039: rejects blank and 200-letter names and preserves emoji in the contact', async () => {
    const auth = await signIn(ANNA);
    const { holdId, holdToken } = await hold(first, at(day, 10));
    const confirm = (name: string) =>
      ctx
        .http()
        .post(`/v1/client/holds/${holdId}/confirm`)
        .set(auth)
        .send({ ...details, holdToken, name });
    await confirm('   ').expect(400);
    await confirm('Ł'.repeat(200)).expect(400);
    await confirm('Anna 🌻').expect(200);
    expect((await ctx.http().get('/v1/client/me/contact').set(auth).expect(200)).body.name).toBe(
      'Anna 🌻',
    );
  });

  it('books with the email of the session, sends no code and the usual emails', async () => {
    const auth = await signIn(ANNA);
    ctx.mail.clear();
    const held = await hold(first, at(day, 10));
    const res = await ctx
      .http()
      .post(`/v1/client/holds/${held.holdId}/confirm`)
      .set(auth)
      // An email in the body is not accepted: it always comes from the session.
      .send({ holdToken: held.holdToken, ...details, wishes: { note: 'Krótko po bokach' } })
      .expect(200);
    expect(res.body).toMatchObject({
      appointment: { status: 'confirmed', time: '10:00' },
      signedIn: true,
      accountCreated: false,
    });
    expect(res.body.manageToken).toEqual(expect.any(String));
    const visit = await ctx.prisma.appointment.findUniqueOrThrow({
      where: { id: held.holdId },
      include: { customer: true },
    });
    expect(visit.customer).toMatchObject({ email: ANNA, name: 'Anna Kowalska' });
    expect(await ctx.prisma.consentRecord.count({ where: { customerId: visit.customerId! } })).toBe(
      1,
    );
    // Already in "My visits".
    const mine = await ctx.http().get('/v1/client/appointments').set(auth).expect(200);
    expect(mine.body.items.map((a: { id: string }) => a.id)).toEqual([held.holdId]);
    await ctx.app.get(OutboxService).drain();
    const subjects = ctx.mail.allTo(ANNA).map((m) => m.subject);
    expect(subjects.some((s) => /kod/i.test(s))).toBe(false);
    expect(subjects.length).toBeGreaterThan(0);

    // The hold is used up: a second confirm is refused.
    await ctx
      .http()
      .post(`/v1/client/holds/${held.holdId}/confirm`)
      .set(auth)
      .send({ holdToken: held.holdToken, ...details })
      .expect(404);
  });

  it('needs a session, the hold token and the accepted terms', async () => {
    const held = await hold(first, at(day, 11));
    await ctx
      .http()
      .post(`/v1/client/holds/${held.holdId}/confirm`)
      .send({ holdToken: held.holdToken, ...details })
      .expect(401);
    const auth = await signIn(ANNA);
    await ctx
      .http()
      .post(`/v1/client/holds/${held.holdId}/confirm`)
      .set(auth)
      .send({ holdToken: 'x'.repeat(43), ...details })
      .expect(404);
    await ctx
      .http()
      .post(`/v1/client/holds/${held.holdId}/confirm`)
      .set(auth)
      .send({ holdToken: held.holdToken, ...details, acceptTerms: false })
      .expect(400);
    await ctx
      .http()
      .post(`/v1/client/holds/not-a-uuid/confirm`)
      .set(auth)
      .send({ holdToken: held.holdToken, ...details })
      .expect(404);
    expect(
      (await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: held.holdId } })).status,
    ).toBe('held');
  });
});
