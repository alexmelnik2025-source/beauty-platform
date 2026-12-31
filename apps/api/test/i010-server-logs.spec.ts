import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { AutoCompleteService } from '../src/booking/auto-complete.service';
import { OutboxService } from '../src/booking/outbox.service';
import { RebookReminderService } from '../src/booking/rebook-reminder.service';
import { VisitPhotosService } from '../src/booking/visit-photos.service';
import { LogClientPushSender } from '../src/client-push/client-push.sender';
import { ClientPushService } from '../src/client-push/client-push.service';
import { formatTiming } from '../src/common/request-timing';
import { APP_CONFIG, type AppConfig } from '../src/config/config';
import { LoyaltyExpiryService } from '../src/loyalty/loyalty-expiry.service';
import { LoyaltyLedger } from '../src/loyalty/loyalty-ledger';
import { SmtpMailService } from '../src/mail/mail.service';
import { InvitationsService } from '../src/organizations/invitations.service';
import { LocationAccessService } from '../src/organizations/location-access.service';
import { PushService } from '../src/push/push.service';
import { ReviewRequestService } from '../src/reviews/review-request.service';
import { BaseApi } from '../src/shop/integrations/base-api';
import { BaseOrdersService } from '../src/shop/integrations/base-orders.service';
import { ShopFeedService } from '../src/shop/integrations/feed.service';
import { SecretBox } from '../src/shop/integrations/secret-box';
import { ShopSyncScheduler } from '../src/shop/integrations/sync-scheduler';
import { ReservationsService } from '../src/shop/reservations.service';
import { LogSmsService } from '../src/sms/sms.service';
import { StaffAlertsJobs } from '../src/staff-alerts/staff-alerts.jobs';
import { VisitSummaryService } from '../src/visit-summary/visit-summary.service';
import { VoucherOrdersService } from '../src/vouchers/voucher-orders.service';
import { WaitlistService } from '../src/waitlist/waitlist.service';
import { at, bookOnline, dayAhead, setUpSalon } from './audit-notif-helpers';
import {
  createOrgWithLocation,
  createTestApp,
  LEGAL_TEXTS,
  resetState,
  signUp,
  type TestContext,
} from './helpers';

let ctx: TestContext;
const timings: string[] = [];
const phone = '+48600500123';
const email = 'i010@example.test';
const name = 'PrivateSalon';
const code = '761249';
const key = 'private-key-i010';
const link = 'https://example.test/manage/private-visit';
const failure = new Error([name, phone, email, code, key, link].join(' '));

function expectPrivate(calls: unknown[][]) {
  expect(calls.length).toBeGreaterThan(0);
  // A raw Error looks empty in JSON but the console prints its message and stack.
  for (const arg of calls.flat()) {
    expect(typeof arg).toBe('string');
    // Six digits can occur inside an unrelated generated row UUID.
    expect(arg).not.toMatch(new RegExp(`\\b${code}\\b`));
    for (const value of [name, phone.slice(1), email, key, 'private-visit']) {
      expect(arg).not.toContain(value);
    }
  }
}

beforeAll(async () => {
  ctx = await createTestApp({ timing: (t) => timings.push(formatTiming(t)) });
  await resetState(ctx);
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await ctx.app.close();
});

it('times a public salon page without its name and refuses a foreign salon edit', async () => {
  const owner = await signUp(ctx, email);
  const other = await signUp(ctx, 'other-i010@example.test');
  const { orgId, locationId, slug } = await createOrgWithLocation(ctx, owner, name);
  const base = `/v1/organizations/${orgId}/locations/${locationId}`;
  const loc = await ctx.http().get(base).set(owner.auth).expect(200);
  const enabled = await ctx
    .http()
    .patch(base)
    .set(owner.auth)
    .send({ version: loc.body.version, onlineBookingEnabled: true, ...LEGAL_TEXTS })
    .expect(200);
  await ctx
    .http()
    .patch(base)
    .set(other.auth)
    .send({ version: enabled.body.version, name: 'Changed' })
    .expect(404);
  const saved = await ctx.prisma.location.findUniqueOrThrow({ where: { id: locationId } });
  expect(saved).toMatchObject({ name: loc.body.name, version: enabled.body.version });
  await ctx
    .http()
    .get('/v1/public/locations/' + slug)
    .query({ code })
    .expect(200);
  expect(timings.at(-1)).toMatch(/^GET \/v1\/public\/locations\/:slug 200 /);
  expect(timings.at(-1)).not.toContain(code);
});

it.each([
  { kind: 'Error', error: failure, requestId: key },
  { kind: 'string', error: failure.message, requestId: phone.slice(1) },
])(
  'keeps a thrown $kind and the client request id out of 500 logs',
  async ({ error, requestId }) => {
    const log = vi.spyOn(Logger.prototype, 'error');
    vi.spyOn(ctx.app.get(InvitationsService), 'preview').mockRejectedValueOnce(error);
    const res = await ctx
      .http()
      .get('/v1/invitations/private-visit')
      .set('x-request-id', requestId)
      .expect(500);
    expect(res.body.error).toMatchObject({ code: 'INTERNAL_ERROR', requestId });
    expect(log.mock.calls[0]?.[0]).toContain('GET /v1/invitations/:token');
    expectPrivate(log.mock.calls);
  },
);

it('keeps the booking SMS and destination out of development logs', async () => {
  const log = vi.spyOn(Logger.prototype, 'log');
  const send = vi.spyOn(SmtpMailService.prototype, 'send').mockResolvedValue(undefined);
  await new LogSmsService().send({ to: phone, text: code + ' ' + name });
  expect(send).toHaveBeenCalledWith({
    to: expect.stringMatching(/^[a-f0-9]{64}@sms\.invalid$/),
    subject: 'Booking SMS',
    text: code + ' ' + name,
  });
  expectPrivate(log.mock.calls);
});

it('keeps push titles and devices out of development logs', async () => {
  const log = vi.spyOn(Logger.prototype, 'log');
  await new LogClientPushSender().send([
    { to: key, title: name, body: link, data: { type: 'client_confirmation' } },
  ]);
  expectPrivate(log.mock.calls);
});

it('does not repeat a push delivery error in a warning', async () => {
  const log = vi.spyOn(Logger.prototype, 'warn');
  vi.spyOn(ctx.prisma, '$queryRaw').mockRejectedValueOnce(failure);
  expect(
    await ctx.app.get(ClientPushService).notify({
      email,
      type: 'client_confirmation',
      locale: 'en',
      text: () => ({ title: name, body: link }),
    }),
  ).toBe(0);
  expectPrivate(log.mock.calls);
});

async function bookVisit() {
  await resetState(ctx);
  const salon = await setUpSalon(ctx);
  const day = dayAhead(3);
  const visit = await bookOnline(ctx, salon, at(day, 10), {
    name,
    email,
    phone,
    locale: 'en',
    acceptTerms: true,
  });
  return { visit, day };
}

it('reports an exhausted retry and an undeliverable alert without their errors', async () => {
  const { visit } = await bookVisit();
  const worker = ctx.app.get(OutboxService);
  const queue = ctx.prisma.notificationOutbox;
  const row = await queue.findFirstOrThrow({
    where: {
      type: 'client_confirmation',
      payload: { path: ['appointmentId'], equals: visit.appointmentId },
    },
  });
  await queue.update({ where: { id: row.id }, data: { attempts: 4, nextAttemptAt: new Date(0) } });
  const log = vi.spyOn(Logger.prototype, 'error');
  vi.spyOn(ctx.mail, 'send').mockRejectedValue(failure);
  await worker.drain();
  expect(await queue.findUnique({ where: { id: row.id } })).toMatchObject({
    status: 'failed',
    attempts: 5,
  });
  expect(await worker.checkAlerts()).toBe(true);
  expect(log).toHaveBeenCalledTimes(3);
  expectPrivate(log.mock.calls);
});

it('keeps the management link and a failed visit completion private', async () => {
  const { day, visit } = await bookVisit();
  await ctx.http().get(`/v1/public/appointments/${visit.manageToken}`).expect(200);
  expect(timings.at(-1)).toMatch(/^GET \/v1\/public\/appointments\/:token 200 /);
  expect(timings.join(' ')).not.toContain(visit.manageToken);

  const log = vi.spyOn(Logger.prototype, 'error');
  vi.spyOn(ctx.app.get(LoyaltyLedger), 'settleReservation').mockRejectedValueOnce(failure);
  expect(await ctx.app.get(AutoCompleteService).run(new Date(at(day, 13)))).toBe(0);
  expectPrivate(log.mock.calls);
  expect(
    await ctx.prisma.appointment.findUnique({ where: { id: visit.appointmentId } }),
  ).toMatchObject({ status: 'confirmed' });
});

it('does not log provider errors after a reservation changes', async () => {
  const log = vi.spyOn(Logger.prototype, 'error');
  const orders = new BaseOrdersService(ctx.prisma, ctx.app.get(BaseApi), ctx.app.get(SecretBox), {
    ...ctx.app.get<AppConfig>(APP_CONFIG),
    OUTBOX_POLL_MS: 1000,
  });
  vi.spyOn(orders, 'pushForLocation').mockRejectedValueOnce(failure);
  orders.soon(randomUUID());
  await new Promise<void>((resolve) => setImmediate(resolve));
  expectPrivate(log.mock.calls);
});

it('does not log the error object when removing expired shop feeds', async () => {
  const log = vi.spyOn(Logger, 'error');
  const feeds = new ShopFeedService(ctx.prisma, ctx.app.get(LocationAccessService), {
    ...ctx.app.get<AppConfig>(APP_CONFIG),
    OUTBOX_POLL_MS: 1000,
  });
  vi.spyOn(feeds, 'removeExpired').mockRejectedValueOnce(failure);
  feeds.onModuleInit();
  feeds.onModuleDestroy();
  await new Promise<void>((resolve) => setImmediate(resolve));
  expectPrivate(log.mock.calls);
});

const cycles = [
  [AutoCompleteService, () => vi.spyOn(ctx.app.get(AutoCompleteService), 'run')],
  [OutboxService, () => vi.spyOn(ctx.app.get(OutboxService), 'expireHolds')],
  [PushService, () => vi.spyOn(ctx.app.get(PushService), 'deliver')],
  [ClientPushService, () => vi.spyOn(ctx.app.get(ClientPushService), 'checkReceipts')],
  [WaitlistService, () => vi.spyOn(ctx.app.get(WaitlistService), 'sweep')],
  [VisitSummaryService, () => vi.spyOn(ctx.app.get(VisitSummaryService), 'run')],
  [ReviewRequestService, () => vi.spyOn(ctx.app.get(ReviewRequestService), 'run')],
  [StaffAlertsJobs, () => vi.spyOn(ctx.app.get(StaffAlertsJobs), 'run')],
  [RebookReminderService, () => vi.spyOn(ctx.app.get(RebookReminderService), 'run')],
  [LoyaltyExpiryService, () => vi.spyOn(ctx.app.get(LoyaltyExpiryService), 'run')],
  [VoucherOrdersService, () => vi.spyOn(ctx.app.get(VoucherOrdersService), 'expireOverdue')],
  [ReservationsService, () => vi.spyOn(ctx.app.get(ReservationsService), 'expireOverdue')],
  [VisitPhotosService, () => vi.spyOn(ctx.app.get(VisitPhotosService), 'purge')],
  [ShopSyncScheduler, () => vi.spyOn(ctx.app.get(BaseOrdersService), 'pushDue')],
] as const;

it.each(cycles.map(([service, spy]) => ({ name: service.name, service, spy })))(
  'reports a failed $name cycle without logging the exception',
  async ({ service, spy }) => {
    const log = vi.spyOn(Logger.prototype, 'error');
    spy().mockRejectedValueOnce(failure);
    await ctx.app.get(service)['tick']();
    expectPrivate(log.mock.calls);
  },
);
