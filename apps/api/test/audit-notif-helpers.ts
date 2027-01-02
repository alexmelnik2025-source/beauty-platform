/**
 * Shared set-up for the notification audit tests (docs/audit/notification-matrix.md, 08.12.2026).
 * One salon in Warsaw: owner, a specialist with an account (Kasia), a manager, a service, working
 * hours every day 08:00–20:00 and online booking on. All addresses are test addresses.
 */
import { vi } from 'vitest';
import { OutboxService } from '../src/booking/outbox.service';
import { PushService } from '../src/push/push.service';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  LEGAL_TEXTS,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

export const TZ = 'Europe/Warsaw';
export const SALON_EMAIL = 'salon@example.com';

export interface Salon {
  owner: SignedInUser;
  kasia: SignedInUser;
  manager: SignedInUser;
  orgId: string;
  locationId: string;
  slug: string;
  base: string;
  serviceId: string;
  staffId: string;
  /** A second specialist without an account. */
  otherStaffId: string;
}

export const CLIENT = {
  name: 'Anna Testowa',
  phone: '+48 600 100 200',
  email: 'anna.client@example.com',
  locale: 'pl',
  acceptTerms: true,
};

export async function setUpSalon(ctx: TestContext): Promise<Salon> {
  const owner = await signUp(ctx, 'owner@example.com', 'Olga Owner');
  const { orgId, locationId, slug } = await createOrgWithLocation(ctx, owner, 'Barber');
  const base = `/v1/organizations/${orgId}/locations/${locationId}`;
  const serviceId = (
    await ctx
      .http()
      .post(`${base}/services`)
      .set(owner.auth)
      .send({ name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 8000 })
      .expect(201)
  ).body.id as string;
  const staff: string[] = [];
  for (const displayName of ['Kasia', 'Ola']) {
    const id = (
      await ctx
        .http()
        .post(`${base}/staff`)
        .set(owner.auth)
        .send({ displayName, serviceIds: [serviceId] })
        .expect(201)
    ).body.id as string;
    await ctx
      .http()
      .put(`${base}/staff/${id}/working-hours`)
      .set(owner.auth)
      .send({
        days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          intervals: [{ start: '08:00', end: '20:00' }],
        })),
      })
      .expect(200);
    staff.push(id);
  }
  const kasia = await signUp(ctx, 'kasia@example.com', 'Kasia');
  await ctx.prisma.membership.create({
    data: { userId: kasia.userId, organizationId: orgId, role: 'staff' },
  });
  await ctx.prisma.staffMember.update({ where: { id: staff[0] }, data: { userId: kasia.userId } });
  const manager = await signUp(ctx, 'manager@example.com', 'Marek');
  await ctx.prisma.membership.create({
    data: {
      userId: manager.userId,
      organizationId: orgId,
      role: 'manager',
      locations: { create: { locationId } },
    },
  });
  const loc = await ctx.http().get(base).set(owner.auth).expect(200);
  await ctx
    .http()
    .patch(base)
    .set(owner.auth)
    .send({
      version: loc.body.version,
      onlineBookingEnabled: true,
      email: SALON_EMAIL,
      ...LEGAL_TEXTS,
    })
    .expect(200);
  return {
    owner,
    kasia,
    manager,
    orgId,
    locationId,
    slug,
    base,
    serviceId,
    staffId: staff[0]!,
    otherStaffId: staff[1]!,
  };
}

export const at = (date: string, hh: number, mm = 0): string =>
  new Date(zonedToInstant(date, hh * 60 + mm, TZ)).toISOString();

export const dayAhead = (days: number): string => addDays(localToday(Date.now(), TZ), days);

export function lastCode(ctx: TestContext, email: string): string {
  const match = ctx.mail.lastTo(email)?.text.match(/\b(\d{6})\b/);
  if (!match?.[1]) throw new Error(`no code sent to ${email}`);
  return match[1];
}

/** Guest books online on the public page: hold → code by email → confirm. */
export async function bookOnline(
  ctx: TestContext,
  salon: Salon,
  start: string,
  client: Record<string, unknown> = CLIENT,
  staffId: string = salon.staffId,
): Promise<{ appointmentId: string; manageToken: string }> {
  const hold = await ctx
    .http()
    .post(`/v1/public/locations/${salon.slug}/holds`)
    .send({ serviceId: salon.serviceId, staffId, start })
    .expect(201);
  await ctx
    .http()
    .post(`/v1/public/holds/${hold.body.holdId}/code`)
    .send({ holdToken: hold.body.holdToken, ...client })
    .expect(202);
  const confirmed = await ctx
    .http()
    .post(`/v1/public/holds/${hold.body.holdId}/confirm`)
    .send({ holdToken: hold.body.holdToken, code: lastCode(ctx, String(client.email)) })
    .expect(200);
  return { appointmentId: hold.body.holdId, manageToken: confirmed.body.manageToken };
}

/** Salon creates a visit in the cabinet (any date, outside working hours allowed). */
export async function bookInSalon(
  ctx: TestContext,
  salon: Salon,
  start: string,
  customer: Record<string, unknown> = {
    name: 'Jan Nowak',
    phone: '+48600000002',
    email: 'jan@example.com',
  },
  actor: SignedInUser = salon.owner,
): Promise<{ id: string; version: number }> {
  const res = await ctx
    .http()
    .post(`${salon.base}/appointments`)
    .set(actor.auth)
    .send({
      serviceId: salon.serviceId,
      staffId: salon.staffId,
      start,
      allowOutsideHours: true,
      customer,
    })
    .expect(201);
  return { id: res.body.id, version: res.body.version };
}

// Forced delivery of visit reminders must not depend on the machine's time of day.
export async function atSalonHour<T>(hour: number, work: () => Promise<T>): Promise<T> {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(at(dayAhead(0), hour)));
  try {
    return await work();
  } finally {
    clock.mockRestore();
  }
}

/** Makes everything pending in the email queue due now and runs the worker once. */
export async function drainNow(ctx: TestContext, hour?: number): Promise<number> {
  await ctx.prisma.$executeRaw`UPDATE notification_outbox
    SET next_attempt_at = now() - interval '1 second', locked_until = NULL WHERE status = 'pending'`;
  return hour === undefined ? drainDue(ctx) : atSalonHour(hour, () => drainDue(ctx));
}

/** Runs the worker once on what is due by now (no time travel). */
export const drainDue = (ctx: TestContext) => ctx.app.get(OutboxService).drain();

export const deliverPush = (ctx: TestContext) => ctx.app.get(PushService).deliver();

export function outboxRows(ctx: TestContext, appointmentId: string) {
  return ctx.prisma.notificationOutbox.findMany({
    where: { payload: { path: ['appointmentId'], equals: appointmentId } },
    orderBy: [{ nextAttemptAt: 'asc' }, { type: 'asc' }],
  });
}

export const subjects = (ctx: TestContext, to: string): string[] =>
  ctx.mail.allTo(to).map((m) => m.subject);
