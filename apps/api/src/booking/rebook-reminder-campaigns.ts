import { randomUUID } from 'node:crypto';
import type { ClientPushNotice } from '../client-push/client-push.service';
import { birthdayGiftPushText } from '../client-push/client-push.texts';
import type { AppConfig } from '../config/config';
import type { Location } from '../generated/prisma/client';
import { couponCode } from '../loyalty/loyalty-ledger';
import type { MailMessage } from '../mail/mail.service';
import type { PrismaService } from '../prisma/prisma.service';
import { addDays, instantToLocal, zonedToInstant } from '../scheduling/time';
import { TOOK_PLACE_WHERE } from '../reviews/took-place';
import { birthdayWindow } from './customers.service';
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
/**
 * Owner 26.12.2026: one gift per client per birthday year, and never two within this many days,
 * whatever happens to the salon's "when to send" setting or to the client's date (a changed
 * birthday, the turn of the year). Two regular gifts are at least 358 days apart (the salon
 * switched from "on the birthday" to "7 days before").
 */
export const BIRTHDAY_GIFT_EVERY_DAYS = 300;
export type BirthdayPayload = {
  locationId: string;
  customerId: string;
  /** The salon's day the message goes. */
  date: string;
  /** The birthday it is for (the coupon's validity counts from it); absent = `date`. */
  birthday?: string;
  couponId: string;
};
type FollowUpPayload = { appointmentId: string };
type MailConfig = Pick<AppConfig, 'APP_WEB_URL' | 'JWT_ACCESS_SECRET'>;

function birthdayDate(location: Location, now: Date) {
  const { minute, date } = instantToLocal(now.getTime(), location.timezone);
  return location.birthdayEnabled && minute >= 9 * 60 && minute < 12 * 60 ? date : null;
}

// Gifts and the client list use the same local date for leap-day birthdays.
export function birthdaysOn(date: string): string[] {
  return [...birthdayWindow(date, 1).keys()];
}

function birthdayCustomers(location: Location, date: string) {
  return {
    organizationId: location.organizationId,
    birthday: { in: birthdaysOn(date) },
    email: { not: null },
    anonymizedAt: null,
  };
}

/**
 * The birthdays a gift goes out for on the salon's day `date`: today's always (the setting "on
 * the birthday", and the catch-up of "7 days before" for a client whose earlier day was missed —
 * the gift was switched on, or the date typed, less than a week before), and the ones
 * `birthdaySendDaysBefore` days ahead.
 */
export function birthdaysToGreet(date: string, daysBefore: number | null): string[] {
  return daysBefore ? [addDays(date, daysBefore), date] : [date];
}

/** Not yet: the queue sends the message again at `until`, without counting a failure. */
export class Postponed extends Error {
  constructor(readonly until: Date) {
    super('Postponed');
  }
}

/** The client's latest visit that took place, in any of the organization's salons. */
export function lastVisit(
  db: Pick<PrismaService, 'appointment'>,
  visit: { customerId: string | null; location: { organizationId: string } },
) {
  return db.appointment.findFirst({
    where: {
      customerId: visit.customerId,
      location: { organizationId: visit.location.organizationId },
      ...TOOK_PLACE_WHERE,
    },
    orderBy: [{ startAt: 'desc' }, { id: 'desc' }],
    select: { id: true },
  });
}

/**
 * N13: the salon's day in the next `days` days the client's birthday gift goes on; null = none.
 * Other advertising waits for it (the gift itself never waits).
 */
export async function nextBirthdayGift(
  db: Pick<PrismaService, 'location' | 'notificationOutbox'>,
  customer: { id: string; organizationId: string; birthday: string | null; email: string | null },
  days: number,
  now: Date,
): Promise<Date | null> {
  if (!customer.birthday || !customer.email) return null;
  const year = now.getUTCFullYear();
  const [locations, gifts] = await Promise.all([
    db.location.findMany({
      where: { organizationId: customer.organizationId, birthdayEnabled: true },
    }),
    db.notificationOutbox.findMany({
      where: {
        dedupeKey: {
          in: [year - 1, year, year + 1, year + 2].map((y) => `${BIRTHDAY}:${customer.id}:${y}`),
        },
      },
      select: { payload: true, status: true },
    }),
  ]);
  const noons = locations.flatMap((location) => {
    const { date: today, minute } = instantToLocal(now.getTime(), location.timezone);
    for (let i = 0; i < days; i++) {
      const date = addDays(today, i);
      const due = birthdaysToGreet(date, location.birthdaySendDaysBefore).some((birthday) =>
        birthdaysOn(birthday).includes(customer.birthday!),
      );
      if (!due) continue;
      const recent = gifts.filter(
        (gift) => (gift.payload as BirthdayPayload).date > addDays(date, -BIRTHDAY_GIFT_EVERY_DAYS),
      );
      if (recent.some((gift) => gift.status !== 'pending')) continue;
      // Past noon a gift that is not waiting in the queue no longer goes today.
      if (i === 0 && minute >= 12 * 60 && !recent.length) continue;
      const noon = zonedToInstant(date, 12 * 60, location.timezone);
      return [Math.max(noon, now.getTime() + 15 * 60_000)];
    }
    return [];
  });
  return noons.length ? new Date(Math.min(...noons)) : null;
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
    for (const birthday of birthdaysToGreet(date, location.birthdaySendDaysBefore)) {
      const customers = await db.customer.findMany({
        where: birthdayCustomers(location, birthday),
        select: { id: true },
      });
      for (const { id } of customers) {
        if (!(await consent(db, id))) continue;
        // The key is the year of the birthday (a gift sent in December for a January birthday
        // belongs to the new year); the look at the neighbouring years covers a date changed
        // after the gift went (20 December → 5 January).
        const year = Number(birthday.slice(0, 4));
        const gifts = await db.notificationOutbox.findMany({
          where: {
            dedupeKey: { in: [year - 1, year, year + 1].map((y) => `${BIRTHDAY}:${id}:${y}`) },
          },
          select: { payload: true },
        });
        const since = addDays(date, -BIRTHDAY_GIFT_EVERY_DAYS);
        if (gifts.some((gift) => (gift.payload as BirthdayPayload).date > since)) continue;
        const result = await db.notificationOutbox.createMany({
          skipDuplicates: true,
          data: {
            type: BIRTHDAY,
            dedupeKey: `${BIRTHDAY}:${id}:${birthday.slice(0, 4)}`,
            payload: {
              locationId: location.id,
              customerId: id,
              date,
              birthday,
              couponId: randomUUID(),
            },
          },
        });
        queued += result.count;
      }
    }
  }
  // Start the delay at delivery, including deliveries delayed by a retry.
  const due = await db.$queryRaw<{ id: string }[]>`
    SELECT a.id FROM notification_outbox n
    JOIN appointment a ON n.dedupe_key = ${REBOOK_REMINDER} || ':' || a.id::text
    JOIN location l ON l.id = a.location_id
    WHERE n.type = ${REBOOK_REMINDER} AND n.status = 'sent' AND l.winback_enabled
      -- N13: with the new rules it counts from the visit (comeback.ts).
      AND NOT l.marketing_rules
      AND n.sent_at <= ${now}::timestamptz - l.winback_days * interval '24 hours'
      AND n.sent_at > ${now}::timestamptz - (l.winback_days + ${REBOOK_WINDOW_DAYS}::int) * interval '24 hours'
      AND NOT EXISTS (
        SELECT 1 FROM notification_outbox q WHERE q.dedupe_key = ${WINBACK} || ':' || a.id::text
      )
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
  return (await birthdayMessages(db, config, payload, now))?.mail ?? null;
}

/**
 * The email and the push (owner 26.12.2026) of a queued birthday gift, with its coupon; null when
 * it should no longer go. Both need the same thing: the card's marketing consent, checked again
 * here. The push goes to the phones of the client app signed in with the card's email.
 */
export async function birthdayMessages(
  db: PrismaService,
  config: MailConfig,
  payload: BirthdayPayload,
  now = new Date(),
): Promise<{ mail: MailMessage[]; push: ClientPushNotice } | null> {
  const birthday = payload.birthday ?? payload.date;
  const location = await db.location.findUnique({ where: { id: payload.locationId } });
  if (!location || birthdayDate(location, now) !== payload.date) return null;
  const customer = await db.customer.findFirst({
    where: { id: payload.customerId, ...birthdayCustomers(location, birthday) },
  });
  if (!customer?.email || !(await consent(db, customer.id))) return null;
  const coupon = await db.$transaction(async (tx) => {
    const program = await tx.loyaltyProgram.upsert({
      where: { organizationId: location.organizationId },
      create: { organizationId: location.organizationId },
      update: {},
    });
    if (!program.maxDiscountPercent) return null;
    const accountKey = {
      programId: program.id,
      customerId: customer.id,
      currency: location.currency,
    };
    const account = await tx.loyaltyAccount.upsert({
      where: { programId_customerId_currency: accountKey },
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
          // Counted from the birthday, also when the gift goes a week earlier.
          zonedToInstant(addDays(birthday, location.birthdayValidityDays), 0, location.timezone),
        ),
      },
    });
  });
  if (!coupon) return null;
  const validThrough = instantToLocal(coupon.expiresAt!.getTime() - 1, location.timezone).date;
  const early = birthday !== payload.date;
  const percent = coupon.discountPercent!;
  return {
    mail: message(config, location, customer, {
      percent,
      code: coupon.code,
      validThrough,
      early,
      timeZone: location.timezone,
    }),
    push: {
      email: customer.email,
      type: 'birthday_gift',
      organizationId: location.organizationId,
      locale: customer.locale,
      text: (locale) =>
        birthdayGiftPushText(locale, {
          salonName: location.name,
          percent,
          validThrough,
          early,
          timeZone: location.timezone,
        }),
    },
  };
}

export async function winbackMail(
  db: PrismaService,
  config: MailConfig,
  payload: FollowUpPayload,
  now = new Date(),
) {
  const visit = await rebookCandidate(db, payload.appointmentId, now, true);
  if (!visit?.customer?.email) return null;
  if (visit.location.marketingRules) {
    // N13: on its own — from the last visit, not from a first reminder.
    const due = visit.endAt.getTime() + visit.location.winbackDays * DAY_MS;
    if (now.getTime() < due) throw new Postponed(new Date(due));
    if ((await lastVisit(db, visit))?.id !== visit.id) return null;
    return message(config, visit.location, visit.customer, visit.location.winbackText);
  }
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
