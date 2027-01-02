import { atSalonHour } from './audit-notif-helpers';
import { clientResponse } from './client-contract';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClientPushService } from '../src/client-push/client-push.service';
import { OutboxService } from '../src/booking/outbox.service';
import { textToHtml } from '../src/mail/compose';
import { visitState } from '../src/mail/visit-change';
import { ReviewRequestService } from '../src/reviews/review-request.service';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import { visitSummaryMessages } from '../src/visit-summary/visit-summary';
import { VisitSummaryService } from '../src/visit-summary/visit-summary.service';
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

/** Push to the client app (Expo) next to the client's emails, and «Czym Cię stylizowaliśmy». */

const TZ = 'Europe/Warsaw';
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const ANNA = 'anna.client@example.com';
const TOKEN = 'ExponentPushToken[AnnaPhone0000001]';
const TOKEN2 = 'ExponentPushToken[AnnaTablet000002]';

let ctx: TestContext;
let owner: SignedInUser;
let orgId: string;
let locationId: string;
let slug: string;
let base: string;
let serviceId: string;
let staffId: string;
let day: string;

const drain = () => ctx.app.get(OutboxService).drain();
const summaries = () => ctx.app.get(VisitSummaryService);

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  ({ orgId, locationId, slug } = await createOrgWithLocation(ctx, owner, 'Barber'));
  base = `/v1/organizations/${orgId}/locations/${locationId}`;
  serviceId = (
    await ctx
      .http()
      .post(`${base}/services`)
      .set(owner.auth)
      .send({ name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 8000 })
      .expect(201)
  ).body.id;
  staffId = (
    await ctx
      .http()
      .post(`${base}/staff`)
      .set(owner.auth)
      .send({ displayName: 'Kasia', serviceIds: [serviceId] })
      .expect(201)
  ).body.id;
  await ctx
    .http()
    .put(`${base}/staff/${staffId}/working-hours`)
    .set(owner.auth)
    .send({
      days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
        weekday,
        intervals: [{ start: '09:00', end: '18:00' }],
      })),
    })
    .expect(200);
  const loc = await ctx.http().get(base).set(owner.auth);
  await ctx
    .http()
    .patch(base)
    .set(owner.auth)
    .send({ version: loc.body.version, onlineBookingEnabled: true, ...LEGAL_TEXTS })
    .expect(200);
  day = addDays(localToday(Date.now(), TZ), 3);
});

/** Signs in to the client app and returns the auth header. */
async function signIn(email = ANNA, locale = 'pl'): Promise<{ Authorization: string }> {
  await ctx.http().post('/v1/client/auth/code').send({ email, locale }).expect(202);
  const code = ctx.mail.lastTo(email)?.text.match(/\b(\d{6})\b/)?.[1];
  const res = await ctx
    .http()
    .post('/v1/client/auth/verify')
    .send({ email, code, clientType: 'mobile' })
    .expect(200);
  return { Authorization: `Bearer ${res.body.token}` };
}

const register = (auth: { Authorization: string }, body: object, status = 204) =>
  ctx.http().post('/v1/client/push-devices').set(auth).send(body).expect(status);

/** Books online as `email`; returns the visit id. */
async function book(hh: number, email = ANNA, marketingConsent = false) {
  const start = new Date(zonedToInstant(day, hh * 60, TZ)).toISOString();
  const h = await ctx
    .http()
    .post(`/v1/public/locations/${slug}/holds`)
    .send({ serviceId, staffId, start })
    .expect(201);
  await ctx
    .http()
    .post(`/v1/public/holds/${h.body.holdId}/code`)
    .send({
      holdToken: h.body.holdToken,
      name: 'Anna Kowalska',
      phone: '+48 600 100 200',
      email,
      locale: 'pl',
      acceptTerms: true,
      marketingConsent,
    })
    .expect(202);
  const code = ctx.mail.lastTo(email)?.text.match(/\b(\d{6})\b/)?.[1];
  const c = await ctx
    .http()
    .post(`/v1/public/holds/${h.body.holdId}/confirm`)
    .send({ holdToken: h.body.holdToken, code })
    .expect(200);
  return c.body.appointment.id as string;
}

/** Puts a row in the email queue as the booking code would. */
async function enqueue(type: string, appointmentId: string, extra: object = {}) {
  const visit = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: appointmentId } });
  await ctx.prisma.notificationOutbox.create({
    data: {
      type,
      payload: { appointmentId, version: visit.version, ...extra },
      dedupeKey: `test:${type}:${appointmentId}:${Math.random()}`,
    },
  });
}

/** Marks the visit done, ended `hoursAgo` hours ago, with these products used at it. */
async function completedWith(
  id: string,
  hoursAgo: number,
  products: { name: string; priceGrosze: number; photo?: boolean }[],
) {
  const end = new Date(Date.now() - hoursAgo * HOUR_MS);
  await ctx.prisma.appointment.update({
    where: { id },
    data: {
      startAt: new Date(end.getTime() - 30 * 60_000),
      endAt: end,
      blockedUntil: end,
      status: 'completed',
    },
  });
  for (const p of products) {
    const product = await ctx.prisma.product.create({
      data: { locationId, name: p.name, priceGrosze: p.priceGrosze, inSalonShop: true },
    });
    if (p.photo) {
      const card = await ctx.prisma.catalogProduct.create({ data: { name: p.name } });
      await ctx.prisma.product.update({
        where: { id: product.id },
        data: { catalogProductId: card.id },
      });
      await ctx.prisma.photo.create({
        data: {
          locationId,
          catalogProductId: card.id,
          contentType: 'image/webp',
          sizeBytes: 1,
          data: Buffer.from('x'),
        },
      });
    }
    await ctx.prisma.visitUsedProduct.create({
      data: { appointmentId: id, productId: product.id },
    });
  }
}

describe('client push devices', () => {
  it('E002: a supplied personId cannot register a phone for another client', async () => {
    const anna = await signIn();
    await signIn('bob@example.com');
    const bob = await ctx.prisma.person.findUniqueOrThrow({ where: { email: 'bob@example.com' } });
    await register(anna, { token: TOKEN, platform: 'ios', personId: bob.id });
    const phone = await ctx.prisma.clientPushDevice.findUniqueOrThrow({
      where: { token: TOKEN },
      include: { person: true },
    });
    expect(phone.person.email).toBe(ANNA);

    const otherOwner = await signUp(ctx, 'other-owner@example.com');
    await createOrgWithLocation(ctx, otherOwner, 'Other salon');
    await register(otherOwner.auth, { token: TOKEN, platform: 'ios', personId: bob.id }, 401);
    expect(await ctx.prisma.clientPushDevice.findMany()).toMatchObject([{ id: phone.id }]);
  });

  it('E002: erasing the person removes devices and pending receipts and stops delivery', async () => {
    await register(await signIn(), { token: TOKEN, platform: 'ios' });
    await book(10);
    await drain();
    expect(await ctx.prisma.clientPushTicket.count()).toBe(1);
    await ctx.prisma.person.delete({ where: { email: ANNA } });
    expect(await ctx.prisma.clientPushDevice.count()).toBe(0);
    expect(await ctx.prisma.clientPushTicket.count()).toBe(0);
    await book(12);
    await drain();
    expect(ctx.clientPush.to(TOKEN)).toHaveLength(1);
  });

  it('E002: the eleventh phone replaces the oldest registration', async () => {
    const auth = await signIn();
    await register(auth, { token: TOKEN, platform: 'ios' });
    await ctx.prisma.clientPushDevice.update({
      where: { token: TOKEN },
      data: { createdAt: new Date(0) },
    });
    const tokens = Array.from({ length: 10 }, (_, i) => `ExpoPushToken[ClientPhone${i}]`);
    for (const token of tokens) await register(auth, { token, platform: 'ios' });
    expect((await ctx.prisma.clientPushDevice.findMany()).map((d) => d.token).sort()).toEqual(
      tokens,
    );
  });

  it('C45: an expired session no longer receives visit details', async () => {
    await register(await signIn(), { token: TOKEN, platform: 'ios' });
    await ctx.prisma.clientSession.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    await book(10);
    await drain();
    expect(ctx.clientPush.to(TOKEN)).toEqual([]);
  });

  it('C45: a late gone receipt cannot remove a new login on the same phone', async () => {
    await register(await signIn(), { token: TOKEN, platform: 'ios' });
    await book(10);
    await drain();
    expect(await ctx.prisma.clientPushTicket.count()).toBe(1);
    await register(await signIn('bob@example.com'), { token: TOKEN, platform: 'ios' });
    await book(12);
    await drain();
    // Only the original visit, never the first account's next visit.
    expect(ctx.clientPush.to(TOKEN)).toHaveLength(1);
    ctx.clientPush.goneLater.add(TOKEN);
    await ctx.app.get(ClientPushService).checkReceipts(new Date(Date.now() + 16 * 60_000));
    expect(
      await ctx.prisma.clientPushDevice.count({ where: { person: { email: 'bob@example.com' } } }),
    ).toBe(1);
  });

  it('C45: simultaneous registrations keep at most ten phones', async () => {
    const auth = await signIn();
    const add = (i: number) =>
      register(auth, { token: `ExpoPushToken[ClientPhone${i}]`, platform: 'ios' });
    for (let i = 0; i < 9; i++) await add(i);
    await Promise.all([add(9), add(10), add(11), add(12)]);
    expect(await ctx.prisma.clientPushDevice.count()).toBe(10);
  });

  it('registers, dedupes by token, and unregisters own phones only', async () => {
    const anna = await signIn();
    await register(anna, { token: TOKEN, platform: 'ios', locale: 'en' });
    await register(anna, { token: TOKEN, platform: 'ios', locale: 'en' });
    expect(await ctx.prisma.clientPushDevice.count()).toBe(1);

    // The same phone signed in by someone else moves to them.
    const bob = await signIn('bob@example.com');
    await register(bob, { token: TOKEN, platform: 'android' });
    const moved = await ctx.prisma.clientPushDevice.findMany({ include: { person: true } });
    expect(moved.map((d) => [d.person.email, d.platform, d.locale])).toEqual([
      ['bob@example.com', 'android', null],
    ]);

    // Anna cannot remove Bob's phone; Bob can; removing again is fine.
    await ctx
      .http()
      .post('/v1/client/push-devices/remove')
      .set(anna)
      .send({ token: TOKEN })
      .expect(204);
    expect(await ctx.prisma.clientPushDevice.count()).toBe(1);
    for (let i = 0; i < 2; i += 1) {
      await ctx
        .http()
        .post('/v1/client/push-devices/remove')
        .set(bob)
        .send({ token: TOKEN })
        .expect(204);
    }
    expect(await ctx.prisma.clientPushDevice.count()).toBe(0);
  });

  it('rejects tokens that are not Expo push tokens, and needs a signed-in client', async () => {
    const anna = await signIn();
    for (const token of [
      'not-a-token',
      'ExponentPushToken[]',
      'https://fcm.googleapis.com/fcm/send/abc',
      `ExponentPushToken[${'a'.repeat(300)}]`,
    ]) {
      expectError((await register(anna, { token, platform: 'ios' }, 400)).body, 'VALIDATION_ERROR');
    }
    expectError(
      (await register(anna, { token: TOKEN, platform: 'windows' }, 400)).body,
      'VALIDATION_ERROR',
    );
    await ctx
      .http()
      .post('/v1/client/push-devices')
      .send({ token: TOKEN, platform: 'ios' })
      .expect(401);
    // The newer "ExpoPushToken[…]" form is accepted too.
    await register(anna, { token: 'ExpoPushToken[AnnaPhone0000003]', platform: 'android' });
  });

  it('signing out removes the phone', async () => {
    const anna = await signIn();
    await register(anna, { token: TOKEN, platform: 'ios' });
    await ctx.http().post('/v1/client/auth/logout').set(anna).expect(204);
    expect(await ctx.prisma.clientPushDevice.count()).toBe(0);
  });
});

describe('push with the client emails', () => {
  it('confirmation: email and push with { type, appointmentId } to every phone of the client', async () => {
    const anna = await signIn();
    await register(anna, { token: TOKEN, platform: 'ios' });
    await register(anna, { token: TOKEN2, platform: 'android', locale: 'en' });
    const id = await book(10);
    await drain();
    expect(
      ctx.mail.sent.filter((m) => m.to === ANNA && /Wizyta potwierdzona/.test(m.subject)),
    ).toHaveLength(1);
    const [pl] = ctx.clientPush.to(TOKEN);
    expect(pl).toMatchObject({
      title: 'Wizyta potwierdzona',
      data: { type: 'client_confirmation', appointmentId: id },
    });
    expect(pl!.body).toContain('Strzyżenie');
    // The phone's own app language wins.
    expect(ctx.clientPush.to(TOKEN2)[0]).toMatchObject({ title: 'Appointment confirmed' });
    // Nobody else's phone, no contacts on the lock screen.
    expect(ctx.clientPush.sent).toHaveLength(2);
    expect(pl!.body).not.toContain('+48');
  });

  it('skips both reminder pushes and emails during quiet hours without blocking confirmation', async () => {
    await register(await signIn(), { token: TOKEN, platform: 'ios' });
    const id = await book(10);
    await enqueue('client_reminder_days', id);
    await enqueue('client_reminder', id);
    await atSalonHour(21, drain);
    expect(ctx.clientPush.to(TOKEN).map((message) => message.data.type)).toEqual([
      'client_confirmation',
    ]);
    expect(ctx.mail.allTo(ANNA).some((m) => m.subject.includes('Przypomnienie'))).toBe(false);
  });

  it('sends a push for each kind of client email', async () => {
    const anna = await signIn();
    await register(anna, { token: TOKEN, platform: 'ios' });
    const id = await book(10);
    await drain();
    ctx.clientPush.clear();
    const visit = await ctx.prisma.appointment.findUniqueOrThrow({
      where: { id },
      include: { staff: true, service: true },
    });
    const after = visitState(visit);
    const before = { ...after, start: new Date(visit.startAt.getTime() - HOUR_MS).toISOString() };
    // "Waiting for the salon" is delivered only while the salon has yet to accept the visit.
    const approval = (approvalRequestedAt: Date | null) =>
      ctx.prisma.appointment.update({ where: { id }, data: { approvalRequestedAt } });
    await approval(new Date());
    await enqueue('client_awaiting_approval', id);
    await drain();
    await approval(null);
    await enqueue('client_reminder_days', id, { startAt: visit.startAt.getTime() });
    await enqueue('client_reminder', id, { startAt: visit.startAt.getTime() });
    await enqueue('client_rescheduled', id);
    await enqueue('client_changed', id, { change: { before, after } });
    await atSalonHour(12, drain);
    await ctx
      .http()
      .post(`${base}/appointments/${id}/cancel`)
      .set(owner.auth)
      .send({ version: visit.version, reason: 'Choroba' })
      .expect(200);
    await drain();
    const pushes = ctx.clientPush.to(TOKEN);
    expect(pushes.map((p) => p.data.type).sort()).toEqual(
      [
        'client_awaiting_approval',
        'client_reminder_days',
        'client_reminder',
        'client_rescheduled',
        'client_changed',
        'client_cancelled',
      ].sort(),
    );
    expect(pushes.every((p) => p.data.appointmentId === id)).toBe(true);
    expect(pushes.find((p) => p.data.type === 'client_changed')?.title).toBe(
      'Twoja wizyta się zmieniła',
    );
    expect(pushes.find((p) => p.data.type === 'client_cancelled')?.title).toBe('Wizyta odwołana');
  });

  it('no push when the email is not sent; one push even when the email is retried', async () => {
    const anna = await signIn();
    await register(anna, { token: TOKEN, platform: 'ios' });
    const id = await book(10);
    await drain();
    ctx.clientPush.clear();
    // A reminder for a time the visit no longer has: neither email nor push.
    await enqueue('client_reminder', id, { startAt: 1 });
    await atSalonHour(12, drain);
    expect(ctx.clientPush.sent).toHaveLength(0);

    // The email provider fails: the push goes once, the email is retried.
    ctx.mail.failNext(1);
    await enqueue('client_rescheduled', id);
    await drain();
    expect(ctx.clientPush.to(TOKEN)).toHaveLength(1);
    await ctx.prisma.notificationOutbox.updateMany({
      where: { status: 'pending', type: 'client_rescheduled' },
      data: { nextAttemptAt: new Date() },
    });
    await drain();
    expect(ctx.clientPush.to(TOKEN)).toHaveLength(1);
    const row = await ctx.prisma.notificationOutbox.findFirstOrThrow({
      where: { type: 'client_rescheduled' },
    });
    expect(row.status).toBe('sent');
  });

  it('Expo failing never holds back the email', async () => {
    const anna = await signIn();
    await register(anna, { token: TOKEN, platform: 'ios' });
    ctx.clientPush.failing = true;
    await book(10);
    await drain();
    expect(ctx.mail.sent.some((m) => m.to === ANNA && /potwierdzona/.test(m.subject))).toBe(true);
    expect(await ctx.prisma.notificationOutbox.count({ where: { status: 'pending' } })).toBe(
      await ctx.prisma.notificationOutbox.count({
        where: { status: 'pending', nextAttemptAt: { gt: new Date() } },
      }),
    );
  });
});

describe('Expo receipts', () => {
  it('E002: a missing receipt expires without resending the push or removing the phone', async () => {
    await register(await signIn(), { token: TOKEN, platform: 'ios' });
    await book(10);
    await drain();
    const ticket = await ctx.prisma.clientPushTicket.findFirstOrThrow();
    const push = ctx.app.get(ClientPushService);
    const spy = vi.spyOn(ctx.clientPush, 'receipts').mockResolvedValue(new Map());
    try {
      await push.checkReceipts(new Date(ticket.createdAt.getTime() + HOUR_MS));
      expect(await ctx.prisma.clientPushTicket.count()).toBe(1);
      await push.checkReceipts(new Date(ticket.createdAt.getTime() + DAY_MS + 1));
      expect(spy).toHaveBeenCalledTimes(1);
      expect(await ctx.prisma.clientPushTicket.count()).toBe(0);
      expect(await ctx.prisma.clientPushDevice.count()).toBe(1);
      expect(ctx.clientPush.to(TOKEN)).toHaveLength(1);
    } finally {
      spy.mockRestore();
    }
  });

  it('E002: overlapping checks remove a gone phone once and keep the delivered one', async () => {
    const anna = await signIn();
    await register(anna, { token: TOKEN, platform: 'ios' });
    await register(anna, { token: TOKEN2, platform: 'android' });
    await book(10);
    await drain();
    expect(await ctx.prisma.clientPushTicket.count()).toBe(2);
    ctx.clientPush.goneLater.add(TOKEN);
    const push = ctx.app.get(ClientPushService);
    const now = new Date(Date.now() + 16 * 60_000);
    const read = ctx.clientPush.receipts.bind(ctx.clientPush);
    let release!: () => void;
    const bothReady = new Promise<void>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    const spy = vi.spyOn(ctx.clientPush, 'receipts').mockImplementation(async (ids) => {
      const result = await read(ids);
      if (++calls === 2) release();
      await bothReady;
      return result;
    });
    try {
      const removed = await Promise.all([push.checkReceipts(now), push.checkReceipts(now)]);
      expect(removed.sort()).toEqual([0, 1]);
      expect(await ctx.prisma.clientPushTicket.count()).toBe(0);
      expect((await ctx.prisma.clientPushDevice.findMany()).map((d) => d.token)).toEqual([TOKEN2]);
    } finally {
      spy.mockRestore();
    }
  });

  it('forgets a phone refused at once or later with DeviceNotRegistered', async () => {
    const anna = await signIn();
    await register(anna, { token: TOKEN, platform: 'ios' });
    await register(anna, { token: TOKEN2, platform: 'android' });
    ctx.clientPush.goneNow.add(TOKEN2);
    await book(10);
    await drain();
    expect((await ctx.prisma.clientPushDevice.findMany()).map((d) => d.token)).toEqual([TOKEN]);
    expect(await ctx.prisma.clientPushTicket.count()).toBe(1);

    const push = ctx.app.get(ClientPushService);
    ctx.clientPush.goneLater.add(TOKEN);
    // Receipts are read 15 minutes later, not at once.
    expect(await push.checkReceipts()).toBe(0);
    expect(await ctx.prisma.clientPushDevice.count()).toBe(1);
    expect(await push.checkReceipts(new Date(Date.now() + 16 * 60_000))).toBe(1);
    expect(await ctx.prisma.clientPushDevice.count()).toBe(0);
    expect(await ctx.prisma.clientPushTicket.count()).toBe(0);
  });

  it('a delivered receipt keeps the phone and drops the ticket', async () => {
    const anna = await signIn();
    await register(anna, { token: TOKEN, platform: 'ios' });
    await book(10);
    await drain();
    const push = ctx.app.get(ClientPushService);
    expect(await push.checkReceipts(new Date(Date.now() + 16 * 60_000))).toBe(0);
    expect(await ctx.prisma.clientPushDevice.count()).toBe(1);
    expect(await ctx.prisma.clientPushTicket.count()).toBe(0);
  });
});

describe('«Czym Cię stylizowaliśmy» after the visit', () => {
  it('once per completed visit with used products: email with products and pickup link, and push', async () => {
    const anna = await signIn();
    await register(anna, { token: TOKEN, platform: 'ios' });
    const id = await book(10);
    await completedWith(id, 1, [
      { name: 'Pomada', priceGrosze: 2500, photo: true },
      { name: 'Szampon', priceGrosze: 4000 },
    ]);
    await drain();
    ctx.clientPush.clear();
    // 2 hours after the end (no review settings): not yet after 1 hour.
    expect(await summaries().run()).toBe(0);
    expect(await summaries().run(new Date(Date.now() + HOUR_MS + 60_000))).toBe(1);
    expect(await summaries().run(new Date(Date.now() + HOUR_MS + 60_000))).toBe(0);
    await drain();
    const mail = ctx.mail.lastTo(ANNA)!;
    expect(mail.subject).toBe('Czym Cię stylizowaliśmy — Barber Centrum');
    expect(mail.text).toContain('Pomada — 25,00');
    expect(mail.text).toContain('Szampon — 40,00');
    expect(mail.text).toContain('płatność na miejscu');
    expect(mail.text).not.toMatch(/rabat|promocj|zniżk/i);
    expect(mail.items?.[0]?.imageUrl).toMatch(/\/v1\/public\/photos\/[0-9a-f-]+$/);
    expect(mail.items?.[1]?.imageUrl).toBeNull();
    const html = textToHtml(mail.text, mail.lang, mail.actions, mail.items);
    expect(html).toContain('<img src="');
    // The link opens the visit page with the products to reserve for pickup.
    const token = new URL(mail.actions![0]!.url).pathname.split('/').pop();
    const used = await ctx.http().get(`/v1/public/appointments/${token}/products/used`).expect(200);
    expect(used.body.products.map((p: { name: string }) => p.name).sort()).toEqual([
      'Pomada',
      'Szampon',
    ]);
    expect(ctx.clientPush.to(TOKEN)).toEqual([
      expect.objectContaining({
        title: 'Czym Cię stylizowaliśmy',
        data: { type: 'visit_summary', appointmentId: id },
      }),
    ]);
    expect(ctx.clientPush.to(TOKEN)[0]!.body).toContain('Pomada, Szampon');
  });

  it('not without used products, not for a visit that is not done, not when the client unsubscribed', async () => {
    const plain = await book(10);
    await completedWith(plain, 3, []);
    const notDone = await book(11, 'jan@example.com');
    await completedWith(notDone, 3, [{ name: 'Wosk', priceGrosze: 3000 }]);
    await ctx.prisma.appointment.update({
      where: { id: notDone },
      data: { status: 'confirmed' },
    });
    const unsubscribed = await book(12, 'ola@example.com', true);
    await completedWith(unsubscribed, 3, [{ name: 'Wosk 2', priceGrosze: 3000 }]);
    const customer = await ctx.prisma.customer.findFirstOrThrow({
      where: { email: 'ola@example.com' },
    });
    await ctx.prisma.consentRecord.create({
      data: {
        customerId: customer.id,
        type: 'marketing',
        version: 'unsubscribe-link',
        granted: false,
      },
    });
    // Without any marketing consent the summary still goes (service information).
    const noConsent = await book(13, 'ewa@example.com', false);
    await completedWith(noConsent, 3, [{ name: 'Olejek', priceGrosze: 3500 }]);
    expect(await summaries().run()).toBe(1);
    const row = await ctx.prisma.notificationOutbox.findFirstOrThrow({
      where: { type: 'visit_summary' },
    });
    expect(row.payload).toEqual({ appointmentId: noConsent });
  });

  it('uses the salon\'s "How was it?" delay; not for long-past visits', async () => {
    const current = await ctx.http().get(`${base}/review-settings`).set(owner.auth).expect(200);
    await ctx
      .http()
      .put(`${base}/review-settings`)
      .set(owner.auth)
      .send({ version: current.body.version, enabled: false, requestHours: 5 })
      .expect(200);
    const id = await book(10);
    await completedWith(id, 3, [{ name: 'Pomada', priceGrosze: 2500 }]);
    expect(await summaries().run()).toBe(0);
    expect(await summaries().run(new Date(Date.now() + 2 * HOUR_MS + 60_000))).toBe(1);
    const old = await book(11, 'jan@example.com');
    await completedWith(old, 5 + 49, [{ name: 'Wosk', priceGrosze: 3000 }]);
    expect(await summaries().run()).toBe(0);
  });

  it('the "How was it?" email no longer repeats the products the summary lists', async () => {
    const current = await ctx.http().get(`${base}/review-settings`).set(owner.auth).expect(200);
    await ctx
      .http()
      .put(`${base}/review-settings`)
      .set(owner.auth)
      .send({ version: current.body.version, enabled: true, requestHours: 2 })
      .expect(200);
    const id = await book(10, ANNA, true);
    await completedWith(id, 3, [{ name: 'Pomada', priceGrosze: 2500 }]);
    await drain();
    expect(await ctx.app.get(ReviewRequestService).run()).toBe(1);
    expect(await summaries().run()).toBe(1);
    ctx.mail.clear();
    await drain();
    const toAnna = ctx.mail.sent.filter((m) => m.to === ANNA);
    expect(toAnna).toHaveLength(2);
    expect(toAnna.filter((m) => m.text.includes('Pomada'))).toHaveLength(1);
    expect(toAnna.find((m) => /jak było/.test(m.subject))?.text).not.toMatch(
      /używał|użyty produkt|użyte produkty/,
    );
  });

  it('does not send a retried product list with an expired visit link', async () => {
    const id = await book(10);
    await completedWith(id, 3, [{ name: 'Pomada', priceGrosze: 2500 }]);
    expect(await summaries().run()).toBe(1);
    const where = { appointmentId: id };
    const tokens = await ctx.prisma.appointmentAccessToken.count({ where });
    expect(
      await visitSummaryMessages(
        ctx.prisma,
        { APP_WEB_URL: 'https://example.com' },
        where,
        new Date(Date.now() + 30 * DAY_MS),
      ),
    ).toBeNull();
    expect(await ctx.prisma.appointmentAccessToken.count({ where })).toBe(tokens);
  });

  it('a visit ended days ago is not summarised late', async () => {
    const id = await book(10);
    await completedWith(id, 3, [{ name: 'Pomada', priceGrosze: 2500 }]);
    expect(await summaries().run(new Date(Date.now() + 3 * DAY_MS))).toBe(0);
  });
});

it('J039: turning push on and off returns no content, even on repeat', async () => {
  const anna = await signIn();
  for (const [path, payload] of [
    ['push-devices', { token: TOKEN, platform: 'ios', locale: 'pl' }],
    ['push-devices', { token: TOKEN, platform: 'android' }],
    ['push-devices/remove', { token: TOKEN }],
    ['push-devices/remove', { token: TOKEN }],
  ] as const) {
    await ctx
      .http()
      .post('/v1/client/' + path)
      .set(anna)
      .send(payload)
      .expect(204)
      .expect(clientResponse('post', path));
  }
  for (const path of ['push-devices', 'push-devices/remove']) {
    const bad = await ctx
      .http()
      .post('/v1/client/' + path)
      .set(anna)
      .send({})
      .expect(400);
    expectError(bad.body, 'VALIDATION_ERROR');
  }
});
