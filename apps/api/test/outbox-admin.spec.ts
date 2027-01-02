import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PushService } from '../src/push/push.service';
import { APP_CONFIG } from '../src/config/config';
import { ClientPushService } from '../src/client-push/client-push.service';
import { LOCK_SECONDS, OutboxService, SimulatedCrash } from '../src/booking/outbox.service';
import { MailRetryableError, maskEmails, ResendMailService } from '../src/mail/mail.service';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  LOCATION,
  openPanel,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

const TZ = 'Europe/Warsaw';
let ctx: TestContext;
let outbox: OutboxService;
let owner: SignedInUser;
let admin: SignedInUser;
let base: string;
let serviceId: string;
let staffId: string;
let day: string;

const at = (hh: number) => new Date(zonedToInstant(day, hh * 60, TZ)).toISOString();

/** A manual appointment with a client email → one confirmation email in the queue. */
const book = (hh: number, email = 'anna@example.com', phone = '+48600100200') =>
  ctx
    .http()
    .post(`${base}/appointments`)
    .set(owner.auth)
    .send({
      serviceId,
      staffId,
      start: at(hh),
      customer: { name: 'Anna', phone, email },
    })
    .expect(201);

// A second in the past: the column keeps milliseconds and Postgres rounds `now()` to them, so
// "now" could be stored up to half a millisecond ahead and the very next drain skipped the email
// as not yet due (the confirmation then stayed "pending" - flaky in CI).
const makeQueueDue = () =>
  ctx.prisma
    .$executeRaw`UPDATE notification_outbox SET next_attempt_at = now() - interval '1 second', locked_until = NULL WHERE status = 'pending'`;

beforeAll(async () => {
  ctx = await createTestApp();
  outbox = ctx.app.get(OutboxService);
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  admin = await signUp(ctx, 'admin@example.com');
  await openPanel(ctx, admin);
  const org = await createOrgWithLocation(ctx, owner, 'Barber');
  base = `/v1/organizations/${org.orgId}/locations/${org.locationId}`;
  serviceId = (
    await ctx
      .http()
      .post(`${base}/services`)
      .set(owner.auth)
      .send({ name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 5000 })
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
  day = addDays(localToday(Date.now(), TZ), 3);
  ctx.mail.clear();
});

describe('E057 delivery under load', () => {
  const due = new Date(0);
  const queue = () => ctx.prisma.notificationOutbox;
  const worker = () =>
    new OutboxService(
      ctx.prisma,
      ctx.mail,
      ctx.app.get(APP_CONFIG),
      ctx.app.get(ClientPushService),
      ctx.app.get(PushService),
    );

  it('claims 2,000 messages once across three concurrent workers', async () => {
    const { body: visit } = await book(10);
    await queue().deleteMany();
    await queue().createMany({
      data: Array.from({ length: 2000 }, (_, index) => ({
        type: 'client_confirmation',
        payload: { appointmentId: visit.id, version: visit.version },
        dedupeKey: 'load-' + index,
        nextAttemptAt: due,
      })),
    });
    const counts = await Promise.all([outbox.drain(), worker().drain(), worker().drain()]);
    expect(counts.reduce((a, b) => a + b, 0)).toBe(2000);
    expect(await queue().count({ where: { status: 'sent', attempts: 1, lockedUntil: null } })).toBe(
      2000,
    );
    expect(ctx.mail.allTo('anna@example.com')).toHaveLength(2000);
  }, 120_000);

  it.each([1, 5])(
    'holds only the same visit’s move until confirmation resolves after %i failures',
    async (failures) => {
      const { body: visit } = await book(10);
      await queue().deleteMany({ where: { type: { not: 'client_confirmation' } } });
      ctx.mail.failNext(1);
      await makeQueueDue();
      await outbox.drain();
      const first = await queue().findFirstOrThrow();
      expect(first).toMatchObject({ status: 'pending', attempts: 1 });
      await ctx
        .http()
        .post(`${base}/appointments/${visit.id}/reschedule`)
        .set(owner.auth)
        .send({ version: visit.version, start: at(11) })
        .expect(200);
      await book(13, 'other@example.com', '+48600100201');
      await queue().updateMany({
        where: { id: { not: first.id }, type: { in: ['client_changed', 'client_confirmation'] } },
        data: { nextAttemptAt: due },
      });
      await worker().drain();
      expect(ctx.mail.allTo('anna@example.com')).toHaveLength(0);
      expect(await queue().count({ where: { type: 'client_confirmation', status: 'sent' } })).toBe(
        1,
      );
      expect(await queue().findFirstOrThrow({ where: { type: 'client_changed' } })).toMatchObject({
        status: 'pending',
        attempts: 0,
      });
      const permanent = failures === 5;
      if (permanent) ctx.mail.failNext(4, 'Mailbox unavailable');
      for (let attempt = 2; attempt <= (permanent ? 5 : 2); attempt++) {
        await queue().update({ where: { id: first.id }, data: { nextAttemptAt: due } });
        await outbox.drain();
      }
      const result = await queue().findUniqueOrThrow({ where: { id: first.id } });
      if (permanent) {
        expect(result).toMatchObject({
          status: 'failed',
          attempts: 5,
          lastError: 'Mailbox unavailable',
          lockedUntil: null,
        });
      } else {
        expect(result).toMatchObject({ status: 'sent', attempts: 2 });
      }
      expect(ctx.mail.allTo('anna@example.com')).toHaveLength(permanent ? 1 : 2);
      expect(await queue().count({ where: { type: 'client_changed', status: 'sent' } })).toBe(1);
    },
  );

  it('skips an erased client and rejects a move from a different salon without queuing mail', async () => {
    const { body: visit } = await book(10);
    const other = await createOrgWithLocation(ctx, owner, 'Other');
    const before = await queue().findMany({ orderBy: { id: 'asc' } });
    await ctx
      .http()
      .post(
        `/v1/organizations/${other.orgId}/locations/${other.locationId}/appointments/${visit.id}/reschedule`,
      )
      .set(owner.auth)
      .send({ version: visit.version, start: at(11) })
      .expect(404);
    expect(await queue().findMany({ orderBy: { id: 'asc' } })).toEqual(before);
    expect(
      await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: visit.id } }),
    ).toMatchObject({ version: visit.version, startAt: new Date(at(10)) });
    await ctx.prisma.customer.update({
      where: { id: visit.customer.id },
      data: { anonymizedAt: new Date(), email: null },
    });
    await makeQueueDue();
    await outbox.drain();
    expect(
      await queue().findFirstOrThrow({ where: { type: 'client_confirmation' } }),
    ).toMatchObject({ status: 'skipped', lockedUntil: null });
    expect(ctx.mail.allTo('anna@example.com')).toHaveLength(0);
  });
});

describe('sending one email at a time', () => {
  it('claims a single email and locks it for 5 minutes', async () => {
    await book(10);
    await book(12);
    expect(
      await ctx.prisma.notificationOutbox.count({ where: { type: 'client_confirmation' } }),
    ).toBe(2);

    // The process "dies" right after the first send: only that email is claimed.
    await expect(
      outbox.drain({
        afterSend: () => {
          throw new SimulatedCrash('process died');
        },
      }),
    ).rejects.toThrow('process died');
    const rows = await ctx.prisma.notificationOutbox.findMany({
      where: { type: 'client_confirmation' },
      orderBy: { id: 'asc' },
    });
    expect(rows.map((r) => r.attempts)).toEqual([1, 0]);
    expect(rows[1]!.lockedUntil).toBeNull();
    const lockedFor = (rows[0]!.lockedUntil!.getTime() - Date.now()) / 1000;
    expect(lockedFor).toBeGreaterThan(LOCK_SECONDS - 30);
    expect(lockedFor).toBeLessThanOrEqual(LOCK_SECONDS + 1);
  });
});

describe('failed emails: monitoring and manual retry', () => {
  async function failCompletely(): Promise<void> {
    // Only the confirmation should take the simulated failures, not tomorrow's reminder or any
    // other queued email: rows made in the same millisecond are claimed in random order, and
    // another row taking some of the failures left the confirmation "pending" (flaky in CI).
    await ctx.prisma.notificationOutbox.deleteMany({
      where: { type: { not: 'client_confirmation' } },
    });
    ctx.mail.failNext(5, 'Mailbox anna@example.com rejected the message');
    for (let i = 0; i < 5; i += 1) {
      await makeQueueDue();
      await outbox.drain();
    }
  }

  it('the administrator sees failed emails without addresses and sends them again once', async () => {
    await book(10);
    await failCompletely();
    const row = await ctx.prisma.notificationOutbox.findFirstOrThrow({
      where: { type: 'client_confirmation' },
    });
    expect(row.status).toBe('failed');
    expect(row.lastError).toBe('Mailbox ***@*** rejected the message');

    const stats = await ctx.http().get('/v1/admin/outbox').set(admin.auth).expect(200);
    expect(stats.body).toMatchObject({ status: 'warning', problems: ['failed'], failed: 1 });
    const failed = await ctx.http().get('/v1/admin/outbox/failed').set(admin.auth).expect(200);
    expect(failed.body).toHaveLength(1);
    expect(failed.body[0]).toMatchObject({ type: 'client_confirmation', attempts: 5 });
    expect(JSON.stringify(failed.body)).not.toContain('anna@example.com');

    const retried = await ctx
      .http()
      .post('/v1/admin/outbox/retry')
      .set(admin.auth)
      .send({ ids: [failed.body[0].id] })
      .expect(200);
    expect(retried.body).toEqual({ requeued: 1 });
    await outbox.drain();
    await outbox.drain();
    expect(ctx.mail.allTo('anna@example.com')).toHaveLength(1);
    const after = await ctx.http().get('/v1/admin/outbox').set(admin.auth).expect(200);
    expect(after.body).toMatchObject({ status: 'ok', failed: 0, sentLast24h: 1 });
  });

  it('only platform administrators reach the queue pages (others get 404)', async () => {
    await ctx.http().get('/v1/admin/outbox').set(owner.auth).expect(404);
    await ctx.http().post('/v1/admin/outbox/retry').set(owner.auth).send({ all: true }).expect(404);
    await ctx.http().get('/v1/admin/outbox').expect(401);
    await ctx.http().get('/v1/admin/outbox/failed').expect(401);
    await ctx.http().get('/v1/admin/outbox/failed').set(owner.auth).expect(404);
    await ctx.http().post('/v1/admin/outbox/retry').send({ all: true }).expect(401);
    const me = await ctx.http().get('/v1/me').set(admin.auth).expect(200);
    expect(me.body.isPlatformAdmin).toBe(true);
    const ownerMe = await ctx.http().get('/v1/me').set(owner.auth).expect(200);
    expect(ownerMe.body.isPlatformAdmin).toBe(false);
  });

  it('alerts the administrators once an hour while there is a problem', async () => {
    await book(10);
    await failCompletely();
    ctx.mail.clear();
    const now = Date.now() + 2 * 3600_000; // independent of alerts sent by earlier tests
    expect(await outbox.checkAlerts(now)).toBe(true);
    expect(ctx.mail.lastTo('admin@example.com')?.subject).toContain('email queue');
    expect(await outbox.checkAlerts(now + 60_000)).toBe(false);
    expect(ctx.mail.allTo('admin@example.com')).toHaveLength(1);
  });

  it('does not grant platform alerts through salon permissions or a former membership', async () => {
    const member = await signUp(ctx, 'team@example.com');
    const { orgId } = await createOrgWithLocation(ctx, owner, 'Second salon');
    const branch = await ctx
      .http()
      .post(`/v1/organizations/${orgId}/locations`)
      .set(owner.auth)
      .send({ ...LOCATION, name: 'Other branch' })
      .expect(201);
    const { id } = await ctx.prisma.membership.create({
      data: {
        userId: member.userId,
        organizationId: orgId,
        role: 'manager',
        locations: { create: { locationId: branch.body.id } },
      },
    });
    const push = ctx.app.get(PushService);
    await push.subscribe(member.userId, {
      endpoint: 'https://fcm.googleapis.com/fcm/send/team',
      keys: { p256dh: 'publicKey', auth: 'authData' },
    });
    await book(10);
    await failCompletely();
    const stats = await outbox.stats();
    const check = async () => {
      await ctx.http().get('/v1/admin/outbox').set(member.auth).expect(404);
      await push.alertOutbox(stats);
      expect(ctx.push.sent).toHaveLength(0);
    };
    await check();
    for (const staffAccess of ['reception', 'specialist', 'specialist_pro'] as const) {
      await ctx.prisma.membership.update({
        where: { id },
        data: {
          role: 'staff',
          staffAccess,
          permissionOverrides: { manageSettings: staffAccess === 'specialist_pro' },
        },
      });
      await check();
    }
    await ctx.prisma.membership.delete({ where: { id } });
    await check();
  });

  it('pushes a stuck queue once to verified platform admins even when mail is down', async () => {
    for (const user of [admin, owner]) {
      await ctx
        .http()
        .post('/v1/me/push-subscriptions')
        .set(user.auth)
        .send({
          endpoint: `https://fcm.googleapis.com/fcm/send/${user.userId}`,
          keys: { p256dh: 'publicKey', auth: 'authData' },
        })
        .expect(204);
    }
    await book(10);
    await ctx.prisma
      .$executeRaw`UPDATE notification_outbox SET next_attempt_at = now() - interval '20 minutes'`;
    const stats = await ctx.http().get('/v1/admin/outbox').set(admin.auth).expect(200);
    expect(stats.body.problems).toEqual(['stuck']);
    ctx.mail.failNext(1);
    const now = Date.now() + 4 * 3600_000;
    await Promise.all([outbox.checkAlerts(now), outbox.checkAlerts(now)]);
    expect(ctx.push.sent).toEqual([
      expect.objectContaining({
        endpoint: `https://fcm.googleapis.com/fcm/send/${admin.userId}`,
        url: '/pl/app/admin/outbox',
        body: expect.stringContaining('20 min'),
      }),
    ]);
    expect(JSON.stringify(ctx.push.sent)).not.toContain('@');
    expect(ctx.clientPush.sent).toHaveLength(0);

    ctx.push.failing.add(ctx.push.sent[0]!.endpoint);
    expect(await outbox.checkAlerts(now + 3600_000)).toBe(true);
    expect(ctx.mail.allTo(admin.email)).toHaveLength(1);
    ctx.push.failing.clear();

    await ctx.prisma.user.update({ where: { id: admin.userId }, data: { emailVerifiedAt: null } });
    await ctx.http().get('/v1/admin/outbox').set(admin.auth).expect(404);
    expect(await outbox.checkAlerts(now + 2 * 3600_000)).toBe(true);
    expect(ctx.push.sent).toHaveLength(1);
    expect(ctx.mail.allTo(admin.email)).toHaveLength(2);
  });

  it('a due email waiting too long counts as stuck', async () => {
    await book(10);
    // Start on a whole second so millisecond rounding cannot shorten the measured age.
    await ctx.prisma
      .$executeRaw`UPDATE notification_outbox SET next_attempt_at = date_trunc('second', now()) - interval '20 minutes'`;
    const stats = await outbox.stats();
    expect(stats.problems).toEqual(['stuck']);
    expect(stats.oldestDueSeconds).toBeGreaterThanOrEqual(20 * 60);
  });
});

describe('cleanup', () => {
  it('deletes sent emails after 30 days and failed ones after 90', async () => {
    const old = (days: number) => new Date(Date.now() - days * 86_400_000);
    const row = (status: 'sent' | 'failed' | 'pending', createdAt: Date, key: string) => ({
      type: 'client_confirmation',
      payload: { appointmentId: '00000000-0000-7000-8000-000000000000', version: 1 },
      status,
      createdAt,
      dedupeKey: key,
    });
    await ctx.prisma.notificationOutbox.createMany({
      data: [
        row('sent', old(31), 'a'),
        row('sent', old(5), 'b'),
        row('failed', old(60), 'c'),
        row('failed', old(91), 'd'),
        row('pending', old(120), 'e'),
      ],
    });
    expect(await outbox.cleanup()).toBe(2);
    const left = await ctx.prisma.notificationOutbox.findMany({ orderBy: { dedupeKey: 'asc' } });
    expect(left.map((r) => r.dedupeKey)).toEqual(['b', 'c', 'e']);
  });
});

describe('Resend: duplicates are refused by idempotency key', () => {
  /** A stand-in for api.resend.com that behaves as its documentation describes. */
  let server: Server;
  let url: string;
  let delivered: string[];
  let lastBody: Record<string, unknown> = {};
  const seen = new Map<string, string>();
  let busyKey: string | undefined;

  beforeAll(async () => {
    server = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        const key = req.headers['idempotency-key'] as string | undefined;
        const reply = (status: number, json: object) => {
          res.writeHead(status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(json));
        };
        if (req.headers.authorization !== 'Bearer re_test') {
          return reply(401, { name: 'missing_api_key' });
        }
        if (key && key === busyKey) return reply(409, { name: 'concurrent_idempotent_requests' });
        if (key && seen.has(key)) {
          if (seen.get(key) !== body) return reply(409, { name: 'invalid_idempotent_request' });
          return reply(200, { id: `email-${key}` });
        }
        if (key) seen.set(key, body);
        lastBody = JSON.parse(body);
        delivered.push(JSON.parse(body).to[0]);
        return reply(200, { id: `email-${delivered.length}` });
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    delivered = [];
    seen.clear();
    busyKey = undefined;
  });

  const message = { to: 'anna@example.com', subject: 'Wizyta potwierdzona', text: 'Do zobaczenia' };

  it('a resend with the same key after a crash delivers nothing new', async () => {
    const mail = new ResendMailService(url, 're_test', 'Salon <no-reply@example.com>');
    await mail.send(message, { idempotencyKey: 'row-1-0' });
    await mail.send(message, { idempotencyKey: 'row-1-0' });
    await mail.send(message, { idempotencyKey: 'row-2-0' });
    expect(delivered).toEqual(['anna@example.com', 'anna@example.com']);
  });

  it('"same key still in progress" is retried later; other refusals are errors', async () => {
    const mail = new ResendMailService(url, 're_test', 'Salon <no-reply@example.com>');
    busyKey = 'row-3-0';
    await expect(mail.send(message, { idempotencyKey: 'row-3-0' })).rejects.toBeInstanceOf(
      MailRetryableError,
    );
    const wrongKey = new ResendMailService(url, 're_wrong', 'Salon <no-reply@example.com>');
    await expect(wrongKey.send(message)).rejects.toThrow('Resend answered 401 missing_api_key');
  });

  it('sends the salon as sender, its reply address and an HTML version (L2)', async () => {
    const mail = new ResendMailService(url, 're_test', 'Salon <no-reply@example.com>');
    await mail.send({
      ...message,
      senderName: 'Berber Moda',
      replyTo: 'salon@example.com',
      lang: 'tr',
    });
    expect(lastBody).toMatchObject({
      from: '"Berber Moda" <no-reply@example.com>',
      to: ['anna@example.com'],
      reply_to: 'salon@example.com',
      text: 'Do zobaczenia',
    });
    expect(lastBody.html).toContain('<html lang="tr">');
  });

  it('removes addresses from error texts', () => {
    expect(maskEmails('550 <anna.k@example.com>: no such user')).toBe(
      '550 <***@***>: no such user',
    );
  });
});
