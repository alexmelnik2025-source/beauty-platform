import { randomUUID } from 'node:crypto';
import type { AppConfig } from '../config/config';
import type { Location } from '../generated/prisma/client';
import { couponCode } from '../loyalty/loyalty-ledger';
import type { PrismaService } from '../prisma/prisma.service';
import { addDays, instantToLocal, zonedToInstant } from '../scheduling/time';
import { birthdayCouponName, marketingEmail } from './marketing-templates';
import {
  DAY_MS,
  REBOOK_REMINDER,
  REBOOK_WINDOW_DAYS,
  rebookCandidate,
  unsubscribeToken,
} from './rebook-reminder';

export const BIRTHDAY = 'customer_birthday';
export const WINBACK = 'rebook_follow_up';
export type BirthdayPayload = {
  locationId: string;
  customerId: string;
  date: string;
  couponId: string;
};
type FollowUpPayload = { appointmentId: string };
type MailConfig = Pick<AppConfig, 'APP_WEB_URL' | 'JWT_ACCESS_SECRET'>;

function birthdayDate(location: Location, now: Date) {
  const { minute, date } = instantToLocal(now.getTime(), location.timezone);
  return location.birthdayEnabled && minute >= 9 * 60 && minute < 12 * 60 ? date : null;
}

/**
 * NB-4: a client born on 29 February is greeted on 1 March in a year without that day, so the
 * gift is not skipped three years out of four.
 */
export function birthdaysOn(date: string): string[] {
  const year = Number(date.slice(0, 4));
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  return date.slice(5) === '03-01' && !leap ? ['03-01', '02-29'] : [date.slice(5)];
}

function birthdayCustomers(location: Location, date: string) {
  return {
    organizationId: location.organizationId,
    birthday: { in: birthdaysOn(date) },
    email: { not: null },
    anonymizedAt: null,
  };
}

async function consent(db: PrismaService, customerId: string) {
  return (
    await db.consentRecord.findFirst({
      where: { customerId, type: 'marketing' },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { granted: true },
    })
  )?.granted;
}

export async function queueCampaigns(db: PrismaService, now: Date) {
  let queued = 0;
  const locations = await db.location.findMany({
    where: { birthdayEnabled: true },
    orderBy: { id: 'asc' },
  });
  for (const location of locations) {
    const date = birthdayDate(location, now);
    if (!date) continue;
    const customers = await db.customer.findMany({
      where: birthdayCustomers(location, date),
      select: { id: true },
    });
    for (const { id } of customers) {
      if (!(await consent(db, id))) continue;
      const result = await db.notificationOutbox.createMany({
        skipDuplicates: true,
        data: {
          type: BIRTHDAY,
          dedupeKey: `${BIRTHDAY}:${id}:${date.slice(0, 4)}`,
          payload: { locationId: location.id, customerId: id, date, couponId: randomUUID() },
        },
      });
      queued += result.count;
    }
  }
  // Start the delay at delivery, including deliveries delayed by a retry.
  const due = await db.$queryRaw<{ id: string }[]>`
    SELECT a.id FROM notification_outbox n
    JOIN appointment a ON n.dedupe_key = ${REBOOK_REMINDER} || ':' || a.id::text
    JOIN location l ON l.id = a.location_id
    WHERE n.type = ${REBOOK_REMINDER} AND n.status = 'sent' AND l.winback_enabled
      AND n.sent_at <= ${now}::timestamptz - l.winback_days * interval '24 hours'
      AND n.sent_at > ${now}::timestamptz - (l.winback_days + ${REBOOK_WINDOW_DAYS}::int) * interval '24 hours'
  `;
  for (const { id } of due) {
    if (!(await rebookCandidate(db, id, now, true))) continue;
    const result = await db.notificationOutbox.createMany({
      skipDuplicates: true,
      data: {
        type: WINBACK,
        dedupeKey: `${WINBACK}:${id}`,
        payload: { appointmentId: id },
      },
    });
    queued += result.count;
  }
  return queued;
}

function message(
  config: MailConfig,
  location: Location,
  customer: { id: string; locale: Location['defaultLocale']; email: string | null },
  offer: Parameters<typeof marketingEmail>[4],
) {
  const root = `${config.APP_WEB_URL}/${customer.locale}`;
  return [
    {
      to: customer.email!,
      lang: customer.locale,
      senderName: location.name,
      ...(location.email ? { replyTo: location.email } : {}),
      ...marketingEmail(
        customer.locale,
        location.name,
        `${root}/b/${location.slug}`,
        `${root}/u/${unsubscribeToken(config.JWT_ACCESS_SECRET, customer.id)}`,
        offer,
      ),
    },
  ];
}

export async function birthdayMail(
  db: PrismaService,
  config: MailConfig,
  payload: BirthdayPayload,
  now = new Date(),
) {
  const location = await db.location.findUnique({ where: { id: payload.locationId } });
  if (!location || birthdayDate(location, now) !== payload.date) return null;
  const customer = await db.customer.findFirst({
    where: { id: payload.customerId, ...birthdayCustomers(location, payload.date) },
  });
  if (!customer?.email || !(await consent(db, customer.id))) return null;
  const coupon = await db.$transaction(async (tx) => {
    const program = await tx.loyaltyProgram.upsert({
      where: { organizationId: location.organizationId },
      create: { organizationId: location.organizationId },
      update: {},
    });
    if (!program.maxDiscountPercent) return null;
    const accountKey = { programId: program.id, customerId: customer.id };
    const account = await tx.loyaltyAccount.upsert({
      where: { programId_customerId: accountKey },
      create: accountKey,
      update: {},
    });
    return tx.loyaltyCoupon.upsert({
      where: { id: payload.couponId },
      update: {},
      create: {
        id: payload.couponId,
        accountId: account.id,
        code: couponCode(),
        name: birthdayCouponName(customer.locale),
        kind: 'discount_percent',
        discountPercent: Math.min(location.birthdayDiscountPercent, program.maxDiscountPercent),
        cost: 0,
        expiresAt: new Date(
          zonedToInstant(
            addDays(payload.date, location.birthdayValidityDays),
            0,
            location.timezone,
          ),
        ),
      },
    });
  });
  if (!coupon) return null;
  const validThrough = instantToLocal(coupon.expiresAt!.getTime() - 1, location.timezone).date;
  return message(config, location, customer, {
    percent: coupon.discountPercent!,
    code: coupon.code,
    validThrough,
  });
}

export async function winbackMail(
  db: PrismaService,
  config: MailConfig,
  payload: FollowUpPayload,
  now = new Date(),
) {
  const visit = await rebookCandidate(db, payload.appointmentId, now, true);
  if (!visit?.customer?.email) return null;
  const first = await db.notificationOutbox.findUnique({
    where: { dedupeKey: `${REBOOK_REMINDER}:${visit.id}` },
  });
  if (!first?.sentAt || first.status !== 'sent') return null;
  const elapsed = (now.getTime() - first.sentAt.getTime()) / DAY_MS;
  if (
    elapsed < visit.location.winbackDays ||
    elapsed >= visit.location.winbackDays + REBOOK_WINDOW_DAYS
  )
    return null;
  return message(config, visit.location, visit.customer, visit.location.winbackText);
}
