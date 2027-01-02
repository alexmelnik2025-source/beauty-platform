import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config/config';
import type {
  Locale,
  Location,
  Prisma,
  ShopOrder,
  ShopOrderMail,
  ShopOrderStatus,
} from '../generated/prisma/client';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { orderPushText, orderSubject, subjects } from './order-texts';
import { ClientPushService } from '../client-push/client-push.service';
import { formatWhen } from '../booking/booking-templates';
import { expiresAt } from './order-deadline';
import { orderNumber } from './order-link';

export const codeSubject = (locale: Locale) => subjects[locale].code;

type Salon = Pick<Location, 'email' | 'defaultLocale' | 'name' | 'organizationId' | 'timezone'>;

export async function queueOrderMail(
  tx: Prisma.TransactionClient,
  order: {
    id: string;
    email: string;
    locale: Locale;
    status: ShopOrderStatus;
    pickupAt: Date | null;
    carrier: string | null;
    trackingNumber: string | null;
  },
  salon: Salon,
  statusUrl: string,
) {
  if (order.status === 'delivered') return;
  const subject =
    order.pickupAt && order.status === 'accepted'
      ? {
          pl: 'Gotowe do odbioru',
          en: 'Ready for pickup',
          ru: 'Заказ готов к выдаче',
          uk: 'Замовлення готове до видачі',
          tr: 'Teslim almaya hazır',
          sq: 'Gati për tërheqje',
          lt: 'Paruošta atsiimti',
          de: 'Zur Abholung bereit',
          fr: 'Prête à retirer',
          es: 'Listo para recoger',
          it: 'Pronto per il ritiro',
          pt: 'Pronta a levantar',
          lv: 'Gatavs saņemšanai',
          et: 'Kättesaamiseks valmis',
          cs: 'Připraveno k vyzvednutí',
          sk: 'Pripravené na vyzdvihnutie',
          nl: 'Klaar om af te halen',
          ro: 'Gata de ridicare',
          bg: 'Готова за вземане',
          hr: 'Spremno za preuzimanje',
          sl: 'Pripravljeno za prevzem',
          da: 'Klar til afhentning',
          sv: 'Redo att hämtas',
          fi: 'Noudettavissa',
          el: 'Έτοιμη για παραλαβή',
          hu: 'Átvehető',
        }[order.locale]
      : orderSubject(order.locale, salon.timezone, order.status);
  const number = order.status === 'shipped' ? order.trackingNumber : null;
  const tracking =
    order.carrier === 'inpost'
      ? 'https://inpost.pl/sledzenie-przesylek?number='
      : order.carrier === 'dpd'
        ? 'https://tracktrace.dpd.com.pl/parcelDetails?p1='
        : null;
  const text = [
    salon.name,
    subject,
    statusUrl,
    number && order.carrier + ' ' + number,
    number && tracking && tracking + encodeURIComponent(number),
  ]
    .filter(Boolean)
    .join('\n');
  // Empty once the salon erased the client (forgetOrders).
  if (order.email)
    await tx.shopOrderMail.create({
      data: {
        orderId: order.id,
        recipient: order.email,
        locale: order.locale,
        subject,
        text,
        notice: order.status === 'cancelled' ? 'cancelled' : null,
      },
    });
  if (order.status === 'new') await queueSalonMail(tx, order.id, salon);
}

async function salonRecipient(tx: Prisma.TransactionClient, salon: Salon) {
  return (
    salon.email ??
    (
      await tx.membership.findFirst({
        where: { organizationId: salon.organizationId, role: 'owner', status: 'active' },
        select: { user: { select: { email: true } } },
        orderBy: { createdAt: 'asc' },
      })
    )?.user.email
  );
}

/** Names nothing but the salon's own order. */
export async function queueSalonMail(
  tx: Prisma.TransactionClient,
  orderId: string,
  salon: Salon,
  subject: string = subjects[salon.defaultLocale].new,
) {
  const recipient = await salonRecipient(tx, salon);
  if (!recipient) return;
  await tx.shopOrderMail.create({
    data: {
      orderId,
      recipient,
      locale: salon.defaultLocale,
      subject,
      text: subject + ' ' + orderId,
    },
  });
}

export async function queueReminder(
  tx: Prisma.TransactionClient,
  order: Pick<ShopOrder, 'id' | 'email' | 'locale' | 'pickupAt'>,
  salon: Salon & Pick<Location, 'timezone'>,
  deadline: Date,
  statusUrl: string,
) {
  const pickup = !!order.pickupAt;
  // Same operational mailbox as the new order. Never give it the buyer's private link.
  const recipient = pickup ? order.email : await salonRecipient(tx, salon);
  if (!recipient) return;
  const locale = pickup ? order.locale : salon.defaultLocale;
  const notice = pickup ? 'pickup' : 'courier';
  const subject = subjects[locale][notice];
  const text = [
    salon.name + ' · ' + orderNumber(order.id),
    subject,
    pickup ? formatWhen(deadline, salon.timezone, locale) : null,
    pickup ? statusUrl : null,
  ]
    .filter(Boolean)
    .join('\n');
  await tx.shopOrderMail.create({
    data: { orderId: order.id, recipient, locale, subject, text, notice, deadline },
  });
}

/** Task A21: one confirmation of the whole order to the client, and to each salon its own part. */
export async function queueClientOrderMail(
  tx: Prisma.TransactionClient,
  client: { email: string; locale: Locale },
  parts: { id: string; salon: Salon; statusUrl: string }[],
) {
  const subject = subjects[client.locale].new;
  await tx.shopOrderMail.create({
    data: {
      orderId: parts[0]!.id,
      recipient: client.email,
      locale: client.locale,
      subject,
      text: [subject, ...parts.map((p) => p.salon.name + '\n' + p.statusUrl)].join('\n\n'),
    },
  });
  for (const { id, salon } of parts) await queueSalonMail(tx, id, salon);
}

/**
 * A letter nobody accepted for five days is not tried any more: mail servers themselves give up
 * after 4–5 days (RFC 5321, 4.5.4.1), and later the news about the order is out of date.
 */
const GIVE_UP_AFTER_MS = 5 * 24 * 60 * 60_000;

/** The smallest UUIDv7 of a moment: letters made earlier have a smaller id. */
function oldestId(now: number): string {
  const hex = (now - GIVE_UP_AFTER_MS).toString(16).padStart(12, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8)}-7000-8000-000000000000`;
}

@Injectable()
export class ShippingMail implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running = false;
  private readonly logger = new Logger(ShippingMail.name);
  constructor(
    private readonly db: PrismaService,
    private readonly mail: MailService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly clientPush: ClientPushService,
  ) {}
  onModuleInit() {
    if (this.config.OUTBOX_POLL_MS > 0) {
      this.timer = setInterval(() => void this.flush(), this.config.OUTBOX_POLL_MS);
      this.timer.unref();
    }
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }
  /** Retry mail independently of Expo. A stale reminder must never invite a second trip. */
  private async prepareNotice(row: ShopOrderMail) {
    const order = await this.db.shopOrder.findUnique({
      where: { id: row.orderId },
      select: {
        email: true,
        status: true,
        pickupAt: true,
        createdAt: true,
        location: {
          select: {
            name: true,
            timezone: true,
            shopReservationDays: true,
            organizationId: true,
            email: true,
            defaultLocale: true,
          },
        },
      },
    });
    if (!order) return false;
    const salon = order.location;
    if (row.notice === 'courier') {
      return (
        !order.pickupAt &&
        order.status === 'new' &&
        expiresAt(order.createdAt, salon) > Date.now() &&
        row.recipient === (await salonRecipient(this.db, salon))
      );
    }
    if (!order.email || row.recipient !== order.email) return false;
    if (row.notice === 'pickup') {
      if (
        !order.pickupAt ||
        !['new', 'accepted'].includes(order.status) ||
        !row.deadline ||
        row.deadline.getTime() <= Date.now() ||
        expiresAt(order.pickupAt, salon) !== row.deadline.getTime()
      )
        return false;
    } else if (order.status !== 'cancelled') return false;
    if (!row.pushedAt) {
      await this.clientPush.notify({
        type: row.notice === 'pickup' ? 'order_pickup_reminder' : 'order_cancelled',
        email: row.recipient,
        locale: row.locale,
        text: (locale) => orderPushText(locale, salon, orderNumber(row.orderId), row.deadline),
      });
      await this.db.shopOrderMail.update({ where: { id: row.id }, data: { pushedAt: new Date() } });
    }
    return true;
  }

  async flush() {
    if (this.running) return;
    this.running = true;
    try {
      for (let i = 0; i < 30; i++) {
        const [claim] = await this.db.$queryRaw<
          { id: string }[]
        >`UPDATE shop_order_mail SET next_attempt_at = now() + interval '5 minutes'
          WHERE id = (SELECT id FROM shop_order_mail WHERE next_attempt_at <= now()
                        AND id >= ${oldestId(Date.now())}::uuid
                      ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED)
          RETURNING id`;
        if (!claim) break;
        const row = await this.db.shopOrderMail.findUniqueOrThrow({ where: { id: claim.id } });
        if (row.notice && !(await this.prepareNotice(row))) {
          await this.db.shopOrderMail.delete({ where: { id: row.id } });
          continue;
        }
        try {
          await this.mail.sendWithDeadline(
            { to: row.recipient, subject: row.subject, text: row.text, lang: row.locale },
            { idempotencyKey: row.id },
          );
        } catch {
          // The claim already schedules the next attempt in five minutes, until the letter is too old.
          this.logger.warn('Shipping email delivery will retry');
          continue;
        }
        await this.db.shopOrderMail.delete({ where: { id: row.id } });
      }
    } catch {
      this.logger.warn('Could not process shipping email queue');
    } finally {
      this.running = false;
    }
  }
}
