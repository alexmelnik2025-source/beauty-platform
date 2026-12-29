import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_CONFIG } from '../src/config/config';
import { PushGoneError } from '../src/push/push.sender';
import { MAX_PARALLEL, PushService } from '../src/push/push.service';
import * as access from '../src/staff-alerts/alert-membership';
import {
  createOrgWithLocation,
  createTestApp,
  PASSWORD,
  resetState,
  type TestContext,
} from './helpers';
import {
  at,
  bookInSalon,
  bookOnline,
  dayAhead,
  deliverPush,
  drainNow,
  outboxRows,
  setUpSalon,
  type Salon,
} from './audit-notif-helpers';

/**
 * Notification audit 08.12.2026 (docs/audit/notification-matrix.md), group "account e-mails,
 * staff web push edge cases and products put aside after booking".
 */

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

describe('N-ACC account e-mails (sent at once, not through the queue)', () => {
  it('N-ACC-01/02: verification and password reset in the account language; the link opens that language’s page (NB-5 fixed 08.12.2026)', async () => {
    await ctx
      .http()
      .post('/v1/auth/register')
      .send({ email: 'uk.user@example.com', password: PASSWORD, name: 'Оксана', locale: 'uk' })
      .expect(202);
    const verify = ctx.mail.lastTo('uk.user@example.com')!;
    expect(verify.lang).toBe('uk');
    expect(verify.text).toMatch(/https?:\/\/\S+\/uk\/verify-email\?token=\S+/);
    await ctx
      .http()
      .post('/v1/auth/forgot-password')
      .send({ email: 'uk.user@example.com' })
      .expect((res) => expect(res.status).toBeLessThan(300));
    const reset = ctx.mail.lastTo('uk.user@example.com')!;
    expect(reset.lang).toBe('uk');
    expect(reset.text).toMatch(/\/uk\/reset-password\?token=\S+/);
    // Unknown address: same answer, no e-mail (no account enumeration).
    const before = ctx.mail.sent.length;
    await ctx
      .http()
      .post('/v1/auth/forgot-password')
      .send({ email: 'nobody@example.com' })
      .expect((res) => expect(res.status).toBeLessThan(300));
    expect(ctx.mail.sent.length).toBe(before);
  });

  it('N-ACC-03/04/05: client app code (ru), invitation (uk, /uk/invite/ link) and business-app code', async () => {
    await ctx
      .http()
      .post('/v1/client/auth/code')
      .send({ email: 'ru.client@example.com', locale: 'ru' })
      .expect(202);
    const clientCode = ctx.mail.lastTo('ru.client@example.com')!;
    expect(clientCode.lang).toBe('ru');
    expect(clientCode.text).toMatch(/\b\d{6}\b/);

    await ctx
      .http()
      .post(`/v1/organizations/${salon.orgId}/invitations`)
      .set(salon.owner.auth)
      .send({
        email: 'new.master@example.com',
        role: 'staff',
        locationIds: [salon.locationId],
        locale: 'uk',
      })
      .expect(201);
    const invitation = ctx.mail.lastTo('new.master@example.com')!;
    expect(invitation.subject).toMatch(/Barber$/);
    expect(invitation.senderName).toBe('Barber');
    expect(invitation.text).toMatch(/\/uk\/invite\/\S+/);

    await ctx
      .http()
      .post('/v1/auth/code')
      .send({ email: 'new.master@example.com', locale: 'uk' })
      .expect(202);
    expect(ctx.mail.lastTo('new.master@example.com')!.text).toMatch(/\b\d{6}\b/);
  });
});

describe('N-PUSH staff web push edge cases', () => {
  const subscribe = (auth: { Authorization: string }, endpoint: string) =>
    ctx
      .http()
      .post('/v1/me/push-subscriptions')
      .set(auth)
      .send({ endpoint, keys: { p256dh: 'BPublicKeyForTests123', auth: 'AuthSecret123' } })
      .expect(204);

  it('C45: a former salon stays hidden and cannot be marked read', async () => {
    const { auth, userId } = salon.kasia;
    await bookOnline(ctx, salon, at(dayAhead(4), 10));
    const { id } = await ctx.prisma.notification.findFirstOrThrow({ where: { userId } });
    await ctx.prisma.membership.deleteMany({ where: { userId } });
    await createOrgWithLocation(ctx, salon.kasia, 'Second salon');
    const url = '/v1/me/notifications';
    await ctx.http().get(url).set(auth).expect(200, []);
    await ctx
      .http()
      .get(url + '/unread-count')
      .set(auth)
      .expect(200, { unread: 0 });
    for (const input of [{ ids: [id] }, { all: true }]) {
      await ctx
        .http()
        .post(url + '/read')
        .set(auth)
        .send(input)
        .expect(200, { updated: 0 });
    }
    expect((await ctx.prisma.notification.findUniqueOrThrow({ where: { id } })).readAt).toBeNull();
  });

  it('C45: simultaneous subscriptions keep at most ten browsers', async () => {
    const add = (i: number) =>
      subscribe(salon.kasia.auth, `https://fcm.googleapis.com/fcm/send/browser${i}`);
    for (let i = 0; i < 9; i++) await add(i);
    await Promise.all([add(9), add(10), add(11), add(12)]);
    expect(await ctx.prisma.pushSubscription.count()).toBe(10);
  });

  it('C45: a late gone response cannot unsubscribe the next browser user', async () => {
    const endpoint = 'https://fcm.googleapis.com/fcm/send/shared';
    await subscribe(salon.kasia.auth, endpoint);
    await bookOnline(ctx, salon, at(dayAhead(4), 10));

    const spy = vi.spyOn(ctx.push, 'send').mockImplementationOnce(async () => {
      await subscribe(salon.owner.auth, endpoint);
      throw new PushGoneError();
    });
    try {
      await deliverPush(ctx);
      expect(
        await ctx.prisma.pushSubscription.count({
          where: { userId: salon.owner.userId, endpoint },
        }),
      ).toBe(1);
    } finally {
      spy.mockRestore();
    }
  });

  const secondServer = () => new PushService(ctx.prisma, ctx.push, ctx.app.get(APP_CONFIG));

  async function queueBooking() {
    await subscribe(salon.kasia.auth, 'https://fcm.googleapis.com/fcm/send/phone');
    await bookOnline(ctx, salon, at(dayAhead(4), 10));
    return ctx.prisma.notification.findFirstOrThrow({ where: { userId: salon.kasia.userId } });
  }

  const expireLease = (id: string) =>
    ctx.prisma.notification.update({ where: { id }, data: { pushLockedUntil: new Date(0) } });

  it('E001: parallel servers claim once and commit the attempt before sending', async () => {
    const { id } = await queueBooking();
    let release!: () => void;
    const pending = new Promise<void>((resolve) => (release = resolve));
    const send = ctx.push.send.bind(ctx.push);
    const spy = vi.spyOn(ctx.push, 'send').mockImplementation(async (...args) => {
      await pending;
      await send(...args);
    });
    const cycles = [deliverPush(ctx), secondServer().deliver()];
    try {
      await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
      // A separate connection must see the attempt and be able to lock the row immediately.
      const rows = await ctx.prisma.$queryRaw`
        SELECT push_attempts, push_locked_until > now() AS leased FROM notification
        WHERE id = ${id}::uuid FOR UPDATE NOWAIT`;
      expect(rows).toEqual([{ push_attempts: 1, leased: true }]);
      expect(await Promise.race(cycles)).toBe(0);
    } finally {
      release();
      await Promise.all(cycles);
      spy.mockRestore();
    }
    expect(ctx.push.sent).toHaveLength(1);
  });

  it('E001: a server delayed during the access check skips a push already sent by its replacement', async () => {
    const { id } = await queueBooking();
    const check = access.mayStillBeTold;
    const spy = vi.spyOn(access, 'mayStillBeTold').mockImplementationOnce(async (...args) => {
      const allowed = await check(...args);
      await expireLease(id);
      await secondServer().deliver();
      return allowed;
    });
    try {
      await deliverPush(ctx);
      expect(ctx.push.sent).toHaveLength(1);
      expect(await ctx.prisma.notification.findUniqueOrThrow({ where: { id } })).toMatchObject({
        pushAttempts: 2,
        pushedAt: expect.any(Date),
      });
    } finally {
      spy.mockRestore();
    }
  });

  it('E001: a late failure cannot release the next server’s lease', async () => {
    const { id } = await queueBooking();
    let fail!: () => void;
    let finish!: () => void;
    const first = new Promise<void>((resolve) => (fail = resolve));
    const retry = new Promise<void>((resolve) => (finish = resolve));
    const send = ctx.push.send.bind(ctx.push);
    const spy = vi
      .spyOn(ctx.push, 'send')
      .mockImplementationOnce(async () => {
        await first;
        throw new Error('delayed failure');
      })
      .mockImplementationOnce(async (...args) => {
        await retry;
        await send(...args);
      });
    const original = deliverPush(ctx);
    let replacement: Promise<number> | undefined;
    try {
      await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
      await expireLease(id);
      replacement = secondServer().deliver();
      await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
      fail();
      await original;
      expect(await deliverPush(ctx)).toBe(0);
    } finally {
      fail();
      finish();
      await Promise.all([original, replacement]);
      spy.mockRestore();
    }
    expect(ctx.push.sent).toHaveLength(1);
    expect(await ctx.prisma.notification.findUniqueOrThrow({ where: { id } })).toMatchObject({
      pushAttempts: 2,
      pushLockedUntil: null,
      pushedAt: expect.any(Date),
    });
  });

  it('C45: two workers cannot send the same pending notification', async () => {
    await subscribe(salon.kasia.auth, 'https://fcm.googleapis.com/fcm/send/phone');
    await bookOnline(ctx, salon, at(dayAhead(4), 10));
    const send = ctx.push.send.bind(ctx.push);
    const spy = vi.spyOn(ctx.push, 'send').mockImplementationOnce(async (...args) => {
      await deliverPush(ctx);
      await send(...args);
    });
    try {
      await deliverPush(ctx);
      expect(ctx.push.sent).toHaveLength(1);
    } finally {
      spy.mockRestore();
    }
  });

  it('C45: a timeout does not block the next recipient or repeat their push', async () => {
    const phone = 'https://fcm.googleapis.com/fcm/send/phone';
    const laptop = 'https://fcm.googleapis.com/fcm/send/laptop';
    await subscribe(salon.kasia.auth, phone);
    await subscribe(salon.owner.auth, laptop);
    await bookOnline(ctx, salon, at(dayAhead(4), 10));
    const spy = vi.spyOn(ctx.push, 'send').mockRejectedValueOnce(new Error('Socket timeout'));
    try {
      await deliverPush(ctx);
      expect(ctx.push.sent).toHaveLength(1);
      await deliverPush(ctx);
      expect(ctx.push.sent.map((m) => m.endpoint).sort()).toEqual([laptop, phone]);
    } finally {
      spy.mockRestore();
    }
  });

  it('C45: a move before delivery only pushes the current time', async () => {
    await subscribe(salon.kasia.auth, 'https://fcm.googleapis.com/fcm/send/phone');
    const day = dayAhead(4);
    const { manageToken } = await bookOnline(ctx, salon, at(day, 10));
    await ctx
      .http()
      .post(`/v1/public/appointments/${manageToken}/reschedule`)
      .send({ start: at(day, 12) })
      .expect(200);
    await deliverPush(ctx);
    expect(ctx.push.sent.map((m) => m.body)).toEqual([expect.stringContaining('12:00')]);
  });

  /** `count` colleagues with one browser each and one notification to push. */
  async function colleagues(count: number): Promise<string[]> {
    const { organizationId } = await ctx.prisma.location.findUniqueOrThrow({
      where: { id: salon.locationId },
    });
    const endpoints: string[] = [];
    for (let i = 0; i < count; i++) {
      const endpoint = `https://fcm.googleapis.com/fcm/send/colleague${i}`;
      endpoints.push(endpoint);
      await ctx.prisma.user.create({
        data: {
          email: `colleague${i}@example.com`,
          name: `Colleague ${i}`,
          passwordHash: 'x',
          memberships: { create: { organizationId, role: 'manager' } },
          pushSubscriptions: { create: { endpoint, p256dh: 'BPublicKey', auth: 'AuthSecret' } },
          notifications: { create: { organizationId, type: 'appointment.cancelled', data: {} } },
        },
      });
    }
    return endpoints;
  }

  it('a device that never answers delays nobody else, and no transaction waits for it', async () => {
    const [stuck, ...others] = await colleagues(20);
    let answer!: () => void;
    const pending = new Promise<void>((resolve) => (answer = resolve));
    const send = ctx.push.send.bind(ctx.push);
    let now = 0;
    let most = 0;
    const spy = vi.spyOn(ctx.push, 'send').mockImplementation(async (target, message) => {
      most = Math.max(most, (now += 1));
      if (target.endpoint === stuck) await pending;
      await send(target, message);
      now -= 1;
    });
    const cycle = deliverPush(ctx);
    try {
      // The sender records a message before the worker commits its receipt and releases the lease.
      await vi.waitFor(async () => {
        expect(spy).toHaveBeenCalledTimes(20);
        // Let the other workers finish their final queue checks before starting the next cycle.
        expect(ctx.app.get(PushService)['sending']).toBe(1);
        expect(ctx.push.sent).toHaveLength(others.length);
        expect(await ctx.prisma.notification.count({ where: { pushedAt: { not: null } } })).toBe(
          others.length,
        );
      }, 10_000);
      expect(ctx.push.sent.map((m) => m.endpoint).sort()).toEqual([...others].sort());
      const waiting = await ctx.prisma.$queryRaw<unknown[]>`
        SELECT 1 FROM pg_stat_activity
        WHERE datname = current_database() AND state LIKE 'idle in transaction%'`;
      expect(waiting).toEqual([]);
      // What comes in while it hangs goes out too, and the next cycle does not take it again.
      await ctx.prisma.notification.updateMany({
        where: { pushedAt: { not: null } },
        data: { pushedAt: null, pushAttempts: 0, pushDeliveredTo: [] },
      });
      expect(await deliverPush(ctx)).toBe(others.length);
      expect(ctx.push.sent).toHaveLength(2 * others.length);
      expect(
        ctx.push.sent
          .slice(others.length)
          .map((m) => m.endpoint)
          .sort(),
      ).toEqual([...others].sort());
      answer();
      expect(await cycle).toBe(20);
      expect(ctx.push.sent.filter((m) => m.endpoint === stuck)).toHaveLength(1);
      expect(most).toBeGreaterThan(1);
      expect(most).toBeLessThanOrEqual(MAX_PARALLEL);
    } finally {
      answer();
      await cycle.finally(() => spy.mockRestore());
    }
  });

  it('gives up on a device after the time limit; the retry goes only to that one', async () => {
    const phone = 'https://fcm.googleapis.com/fcm/send/phone';
    const laptop = 'https://fcm.googleapis.com/fcm/send/laptop';
    await subscribe(salon.kasia.auth, phone);
    await subscribe(salon.kasia.auth, laptop);
    await bookOnline(ctx, salon, at(dayAhead(4), 10));
    const service = ctx.app.get(PushService);
    const limit = service.sendLimitMs;
    const send = ctx.push.send.bind(ctx.push);
    const spy = vi.spyOn(ctx.push, 'send').mockImplementation(async (target, message) => {
      if (target.endpoint === phone) await new Promise(() => undefined);
      await send(target, message);
    });
    service.sendLimitMs = 100;
    try {
      expect(await deliverPush(ctx)).toBe(1);
      expect(ctx.push.sent.map((m) => m.endpoint)).toEqual([laptop]);
      spy.mockRestore();
      expect(await deliverPush(ctx)).toBe(1);
      expect(ctx.push.sent.map((m) => m.endpoint)).toEqual([laptop, phone]);
      expect(await deliverPush(ctx)).toBe(0);
    } finally {
      service.sendLimitMs = limit;
      spy.mockRestore();
    }
  });

  it('after a crash another server waits for the lease and skips the devices already reached', async () => {
    const phone = 'https://fcm.googleapis.com/fcm/send/phone';
    const laptop = 'https://fcm.googleapis.com/fcm/send/laptop';
    await subscribe(salon.kasia.auth, phone);
    await subscribe(salon.kasia.auth, laptop);
    await bookOnline(ctx, salon, at(dayAhead(4), 10));
    let answer!: () => void;
    const pending = new Promise<void>((resolve) => (answer = resolve));
    const send = ctx.push.send.bind(ctx.push);
    const spy = vi.spyOn(ctx.push, 'send').mockImplementation(async (target, message) => {
      if (target.endpoint === phone) await pending;
      await send(target, message);
    });
    const { userId } = salon.kasia;
    const crashed = deliverPush(ctx);
    try {
      const row = () => ctx.prisma.notification.findFirstOrThrow({ where: { userId } });
      await vi.waitFor(async () => expect((await row()).pushDeliveredTo).toHaveLength(1), 5_000);
      expect(await deliverPush(ctx)).toBe(0);
      // The first server is gone: its time runs out.
      await ctx.prisma.notification.updateMany({ data: { pushLockedUntil: new Date(0) } });
      spy.mockRestore();
      expect(await deliverPush(ctx)).toBe(1);
      expect(ctx.push.sent.map((m) => m.endpoint)).toEqual([laptop, phone]);
      answer();
      await crashed;
      expect((await row()).pushDeliveredTo).toHaveLength(2);
    } finally {
      answer();
      await crashed.finally(() => spy.mockRestore());
    }
  });

  it('N-PUSH-02: a device failing for a while gets at most 5 attempts; a "gone" device is forgotten; a notification older than 1 hour is not pushed', async () => {
    const good = 'https://fcm.googleapis.com/fcm/send/good';
    const flaky = 'https://fcm.googleapis.com/fcm/send/flaky';
    const gone = 'https://fcm.googleapis.com/fcm/send/gone';
    for (const e of [good, flaky, gone]) await subscribe(salon.kasia.auth, e);
    ctx.push.failing.add(flaky);
    ctx.push.gone.add(gone);
    await bookOnline(ctx, salon, at(dayAhead(4), 10));
    for (let i = 0; i < 5; i += 1) expect(await deliverPush(ctx)).toBe(1);
    expect(await deliverPush(ctx)).toBe(0);
    // The good device got it once (not again on the retries of the flaky one).
    expect(ctx.push.sent.filter((p) => p.endpoint === good)).toHaveLength(1);
    const row = await ctx.prisma.notification.findFirstOrThrow({
      where: { userId: salon.kasia.userId },
    });
    expect(row.pushAttempts).toBe(5);
    expect(row.pushedAt).toBeNull();
    expect(await ctx.prisma.pushSubscription.count({ where: { endpoint: gone } })).toBe(0);

    // An old notification (server was down > 1 hour) stays in the feed but is not pushed.
    ctx.push.failing.clear();
    ctx.push.sent.length = 0;
    await bookOnline(ctx, salon, at(dayAhead(4), 12), {
      name: 'Ewa',
      phone: '+48 600 100 201',
      email: 'ewa@example.com',
      locale: 'pl',
      acceptTerms: true,
    });
    await ctx.prisma.notification.updateMany({
      where: { pushedAt: null },
      data: { createdAt: new Date(Date.now() - 61 * 60_000) },
    });
    await deliverPush(ctx);
    expect(ctx.push.sent).toEqual([]);
  });

  it('E001: a queued push stays untouched after the specialist leaves for another salon', async () => {
    const { userId } = salon.kasia;
    const row = await queueBooking();
    await ctx.prisma.membership.deleteMany({ where: { userId, organizationId: salon.orgId } });
    await createOrgWithLocation(ctx, salon.kasia, 'Other salon');
    expect(await deliverPush(ctx)).toBe(0);
    expect(ctx.push.sent).toEqual([]);
    expect(await ctx.prisma.notification.findUniqueOrThrow({ where: { id: row.id } })).toEqual(row);
  });

  it('N-PUSH-03: a specialist removed from the salon gets no push and no feed for it', async () => {
    await subscribe(salon.kasia.auth, 'https://fcm.googleapis.com/fcm/send/kasia');
    // Removing a member deletes the membership; the calendar profile keeps the account link.
    await ctx.prisma.membership.deleteMany({ where: { userId: salon.kasia.userId } });
    await bookOnline(ctx, salon, at(dayAhead(4), 10));
    await deliverPush(ctx);
    expect(ctx.push.sent).toEqual([]);
    expect(await ctx.prisma.notification.count({ where: { userId: salon.kasia.userId } })).toBe(0);
  });

  describe('a push waiting to go out when the person lost the access or the right', () => {
    const endpoint = 'https://fcm.googleapis.com/fcm/send/phone';
    let locationId: string;
    beforeEach(async () => {
      locationId = salon.locationId;
      await ctx.prisma.membership.update({
        where: {
          userId_organizationId: { userId: salon.kasia.userId, organizationId: salon.orgId },
        },
        data: { locations: { create: { locationId } } },
      });
    });
    /** Queued now, with the access the person has at this moment. */
    const queue = (userId: string, type: string, data: object = {}) =>
      ctx.prisma.notification.create({
        data: {
          userId,
          organizationId: salon.orgId,
          type,
          data: { locationId, date: dayAhead(0), time: '09:00', ...data },
        },
      });
    const change = (userId: string, data: object) =>
      ctx.prisma.membership.update({
        where: { userId_organizationId: { userId, organizationId: salon.orgId } },
        data,
      });
    const monthly = {
      monthly: {
        month: '2026-11',
        currency: 'PLN',
        revenueGrosze: 100000,
        ownerEarningsGrosze: 50000,
        visits: 9,
        noShows: 0,
        payouts: [],
        topServices: [],
      },
    };
    const lowStock = { productId: 'p', productName: 'Pomada', stock: 1, threshold: 2 };
    const order = { order: { id: 'o', number: '#1', pickup: null } };
    const SHOP = { staffAccess: 'specialist_pro', permissionOverrides: { manageShop: true } };

    it.each([
      ['summary.monthly', monthly, { role: 'owner' }, { role: 'manager' }],
      ['shop.sync_failed', { failures: 2 }, { role: 'owner' }, { role: 'manager' }],
      ['shop.low_stock', lowStock, { role: 'manager' }, { role: 'staff' }],
      ['summary.morning', { summary: { visits: 3 } }, { role: 'manager' }, { role: 'staff' }],
      ['visits.unclosed', { visits: [] }, { role: 'manager' }, { role: 'staff' }],
      ['appointment.awaiting_approval', {}, { role: 'manager' }, { role: 'staff' }],
      ['shop.order_cancelled', order, SHOP, { permissionOverrides: {} }],
      ['shop.order_cancelled', order, SHOP, { staffAccess: 'specialist' }],
    ])('%s: sent with the right, not after it was taken away', async (type, data, had, lost) => {
      const { userId } = salon.kasia;
      await subscribe(salon.kasia.auth, endpoint);
      await change(userId, had);
      await queue(userId, type, data);
      await deliverPush(ctx);
      expect(ctx.push.sent).toHaveLength(1);
      ctx.push.clear();
      const late = await queue(userId, type, data);
      await change(userId, lost);
      await deliverPush(ctx);
      expect(ctx.push.sent).toEqual([]);
      // Settled for good: giving the right back does not send old news.
      await change(userId, had);
      await deliverPush(ctx);
      expect(ctx.push.sent).toEqual([]);
      expect(await ctx.prisma.notification.count({ where: { id: late.id } })).toBe(1);
    });

    it('a gift voucher waiting for payment only to those who may still take it', async () => {
      const { userId } = salon.kasia;
      await subscribe(salon.kasia.auth, endpoint);
      const person = await ctx.prisma.person.create({ data: { email: 'buyer@example.com' } });
      const send = async (number: number, rights: object) => {
        const row = await ctx.prisma.giftVoucherOrder.create({
          data: {
            locationId,
            personId: person.id,
            number,
            amountGrosze: 20000,
            buyerName: 'Anna',
            gift: false,
            expiresAt: new Date(Date.now() + 86_400_000),
          },
        });
        const voucherOrder = { id: row.id, number, amountGrosze: 20000, currency: 'PLN' };
        await queue(userId, 'voucher.order_new', { voucherOrder });
        await change(userId, { permissionOverrides: rights });
        await deliverPush(ctx);
        return ctx.push.sent.length;
      };
      expect(await send(1, { sellVouchers: true })).toBe(1);
      expect(await send(2, {})).toBe(1);
    });

    it('nothing about a salon the person was taken off, in the same organization', async () => {
      const { userId } = salon.kasia;
      await subscribe(salon.kasia.auth, endpoint);
      await subscribe(salon.manager.auth, `${endpoint}-manager`);
      const news = async () => {
        await queue(userId, 'summary.morning', { staffName: 'Kasia', summary: { visits: 3 } });
        await queue(userId, 'statement.monthly', {
          statement: { month: '2026-11', currency: 'PLN', totalGrosze: 100 },
        });
        await queue(salon.manager.userId, 'appointment.cancelled', { customerName: 'Anna' });
      };
      await news();
      await deliverPush(ctx);
      expect(ctx.push.sent).toHaveLength(3);
      ctx.push.clear();
      await news();
      await ctx.prisma.membershipLocation.deleteMany({ where: { locationId } });
      await deliverPush(ctx);
      expect(ctx.push.sent).toEqual([]);
    });
  });
});

describe('N-RES products put aside after the booking (finding NB-2: the salon is told, owner 08.12)', () => {
  it('N-RES-01: a product added to an existing visit by the manage link gives the salon a feed row, and the client no e-mail', async () => {
    await ctx.prisma.product.create({
      data: {
        country: 'PL',
        currency: 'PLN',
        locationId: salon.locationId,
        name: 'Pomada',
        priceGrosze: 4500,
        stockQuantity: 5,
        inSalonShop: true,
      },
    });
    const { appointmentId, manageToken } = await bookOnline(ctx, salon, at(dayAhead(4), 10));
    await drainNow(ctx);
    const feedBefore = await ctx.prisma.notification.count();
    const outboxBefore = (await outboxRows(ctx, appointmentId)).length;
    ctx.mail.clear();
    const list = await ctx
      .http()
      .get(`/v1/public/appointments/${manageToken}/products`)
      .expect(200);
    const product = list.body.available.find((p: { name: string }) => p.name === 'Pomada');
    await ctx
      .http()
      .post(`/v1/public/appointments/${manageToken}/products`)
      .send({ productId: product.id, quantity: 1 })
      .expect((res) => expect(res.status).toBeLessThan(300));
    const reserved = await ctx.prisma.productReservation.count({
      where: { appointmentId, status: 'reserved' },
    });
    expect(reserved).toBe(1);
    await drainNow(ctx);
    expect(await ctx.prisma.notification.count()).toBeGreaterThan(feedBefore);
    expect((await outboxRows(ctx, appointmentId)).length).toBe(outboxBefore);
    expect(ctx.mail.sent).toEqual([]);
  });

  it('N-RES-02: a product waiting on the visit is listed in the client reminder (salon e-mail and feed at online booking: test/booking-products.spec.ts)', async () => {
    await bookInSalon(ctx, salon, at(dayAhead(4), 11));
    const visit = await ctx.prisma.appointment.findFirstOrThrow({});
    await ctx.prisma.productReservation.create({
      data: {
        appointmentId: visit.id,
        locationId: salon.locationId,
        name: 'Pomada',
        quantity: 2,
        unitPriceGrosze: 4500,
      },
    });
    await drainNow(ctx);
    const reminder = ctx.mail
      .allTo('jan@example.com')
      .find((m) => m.subject.startsWith('Przypomnienie'))!;
    expect(reminder.text).toContain('Czeka na Ciebie w salonie: Pomada × 2');
  });
});
