import type { ClientPushNotice } from '../client-push/client-push.service';
import {
  productLine,
  VISIT_SUMMARY_WORDS,
  visitSummaryPushText,
} from '../client-push/client-push.texts';
import { generateToken, hashToken } from '../common/crypto';
import type { MailMessage } from '../mail/mail.service';
import type { PrismaService } from '../prisma/prisma.service';
import { REQUEST_WINDOW_HOURS } from '../reviews/review-request';
import { DEFAULT_REVIEW_SETTINGS } from '../reviews/reviews.service';

/**
 * «Czym Cię stylizowaliśmy» (owner, 08.12.2026): after a visit the salon marked as done
 * ("completed", also by "paid"), the client gets the products used at it — name, photo, price —
 * with a link to reserve them for pickup at the salon (paid there). Email + push, once per visit.
 *
 * Sent at the same moment as "How was it?": `requestHours` of the salon's review settings after
 * the visit ends (2 h when the salon never set them), within the same 48-hour window.
 *
 * It is service information about the client's own visit, not marketing: no marketing consent is
 * needed and the text has no discounts or promotions. But a client who explicitly withdrew
 * marketing emails (the last marketing consent record says "no" — e.g. the unsubscribe link) does
 * not get it: the list still invites a purchase.
 */
export const VISIT_SUMMARY = 'visit_summary';
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
/** The link works as long as the "used products" part of the visit page does. */
const LINK_DAYS = 30;
/** The longest `requestHours` a salon may choose (see reviews.schemas.ts). */
export const MAX_DELAY_HOURS = 72;

export interface VisitSummaryNotification {
  appointmentId: string;
}

type Db = Pick<PrismaService, 'appointment' | 'consentRecord' | 'reviewSettings' | 'person'>;

/** Hours after the visit's end when the summary goes (the "How was it?" delay of the salon). */
async function delayHours(db: Db, locationId: string): Promise<number> {
  const settings = await db.reviewSettings.findUnique({
    where: { locationId },
    select: { requestHours: true },
  });
  return settings?.requestHours ?? DEFAULT_REVIEW_SETTINGS.requestHours;
}

/** Whether the client explicitly said "no" to the salon's non-essential emails. */
export async function optedOut(db: Pick<Db, 'consentRecord'>, customerId: string) {
  const last = await db.consentRecord.findFirst({
    where: { customerId, type: 'marketing' },
    orderBy: { createdAt: 'desc' },
    select: { granted: true },
  });
  return last?.granted === false;
}

/**
 * Whether the client turned off "Otrzymuj listę produktów użytych podczas wizyty" in their account
 * (the web "Moje wizyty" or the client app): then no list of used products, by email or push.
 */
export async function productListDeclined(
  db: Pick<Db, 'person'>,
  email: string | null,
): Promise<boolean> {
  if (!email) return false;
  const person = await db.person.findUnique({
    where: { email: email.toLowerCase() },
    select: { receiveVisitSummary: true },
  });
  return person?.receiveVisitSummary === false;
}

/** The visit with what the summary needs, when it may (still) go; else null. */
export async function visitSummaryCandidate(
  db: Db,
  appointmentId: string,
  now: Date,
  options: { checkTime?: boolean } = {},
) {
  const visit = await db.appointment.findUnique({
    where: { id: appointmentId },
    include: {
      location: true,
      service: true,
      staff: true,
      customer: true,
      usedProducts: {
        select: {
          product: {
            select: {
              name: true,
              priceGrosze: true,
              sortOrder: true,
              variantPhotoId: true,
              catalogProduct: { select: { photo: { select: { id: true } } } },
            },
          },
        },
        orderBy: { productId: 'asc' },
      },
    },
  });
  if (!visit?.customer || visit.status !== 'completed' || visit.usedProducts.length === 0) {
    return null;
  }
  const { customer } = visit;
  if (!customer.email || customer.anonymizedAt) return null;
  if (options.checkTime !== false) {
    const due = visit.endAt.getTime() + (await delayHours(db, visit.locationId)) * HOUR_MS;
    if (due > now.getTime() || due + REQUEST_WINDOW_HOURS * HOUR_MS <= now.getTime()) return null;
  }
  if (await optedOut(db, customer.id)) return null;
  if (await productListDeclined(db, customer.email)) return null;
  return visit;
}

/** Whether the summary covers this visit's products, so another email need not list them. */
export async function visitSummaryCovers(db: Db, appointmentId: string): Promise<boolean> {
  return (
    (await visitSummaryCandidate(db, appointmentId, new Date(), { checkTime: false })) !== null
  );
}

/** The email and the push of a queued summary, or null when it should no longer go. */
export async function visitSummaryMessages(
  db: Db & Pick<PrismaService, '$transaction'>,
  config: { APP_WEB_URL: string },
  payload: VisitSummaryNotification,
  now = new Date(),
): Promise<{ mail: MailMessage; push: ClientPushNotice } | null> {
  // Time is checked when queued; a retried email still goes.
  const visit = await visitSummaryCandidate(db, payload.appointmentId, now, { checkTime: false });
  if (!visit?.customer?.email) return null;
  const expiresAt = new Date(visit.endAt.getTime() + LINK_DAYS * DAY_MS);
  if (expiresAt <= now) return null;
  const locale = visit.locale;
  const w = VISIT_SUMMARY_WORDS[locale] ?? VISIT_SUMMARY_WORDS.pl;
  const products = [...visit.usedProducts]
    .map((u) => u.product)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  // Only token hashes are stored, so the email gets a fresh link to the visit page.
  const token = generateToken();
  const { customer } = visit;
  const issued = await db.$transaction(async (tx) => {
    // Erasure updates the customer before revoking links. Hold the same row until
    // this link is stored, or skip it if erasure or an email change won the race.
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM customer
      WHERE id = ${customer.id}::uuid AND anonymized_at IS NULL AND email = ${customer.email}
      FOR SHARE`;
    if (!rows.length) return false;
    await tx.appointmentAccessToken.create({
      data: { appointmentId: visit.id, tokenHash: hashToken(token), expiresAt },
    });
    return true;
  });
  if (!issued) return null;
  const link = `${config.APP_WEB_URL}/${locale}/m/${token}#used-products-title`;
  const items = products.map((p) => {
    const photoId = p.variantPhotoId ?? p.catalogProduct?.photo?.id;
    return {
      line: productLine(locale, p, visit.location.currency),
      imageUrl: photoId ? `${config.APP_WEB_URL}/v1/public/photos/${photoId}` : null,
    };
  });
  const text = [
    w.intro(visit.location.name, visit.service.name, visit.staff.displayName),
    items.map((i) => i.line).join('\n'),
    w.pickup,
    `${w.action}:\n${link}`,
  ].join('\n\n');
  return {
    mail: {
      to: visit.customer.email,
      subject: `${w.title} — ${visit.location.name}`,
      text,
      items,
      actions: [{ label: w.action, url: link }],
      lang: locale,
      senderName: visit.location.name,
      ...(visit.location.email ? { replyTo: visit.location.email } : {}),
    },
    push: {
      email: visit.customer.email,
      type: 'visit_summary',
      appointmentId: visit.id,
      locale,
      text: (l) =>
        visitSummaryPushText(l, {
          salonName: visit.location.name,
          products: products.map((p) => p.name),
        }),
    },
  };
}
