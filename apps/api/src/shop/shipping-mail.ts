import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config/config';
import type { Locale, Location, Prisma, ShopOrderStatus } from '../generated/prisma/client';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';

const subjects = {
  pl: {
    new: 'Nowe zamówienie',
    accepted: 'Zamówienie przyjęte',
    shipped: 'Zamówienie wysłane',
    cancelled: 'Zamówienie anulowane',
    code: 'Kod potwierdzenia zamówienia',
  },
  en: {
    new: 'New order',
    accepted: 'Order accepted',
    shipped: 'Order shipped',
    cancelled: 'Order cancelled',
    code: 'Order confirmation code',
  },
  ru: {
    new: 'Новый заказ',
    accepted: 'Заказ принят',
    shipped: 'Заказ отправлен',
    cancelled: 'Заказ отменён',
    code: 'Код подтверждения заказа',
  },
  uk: {
    new: 'Нове замовлення',
    accepted: 'Замовлення прийнято',
    shipped: 'Замовлення відправлено',
    cancelled: 'Замовлення скасовано',
    code: 'Код підтвердження замовлення',
  },
  sq: {
    new: 'Porosi e re',
    accepted: 'Porosia u pranua',
    shipped: 'Porosia u dërgua',
    cancelled: 'Porosia u anulua',
    code: 'Kodi i konfirmimit të porosisë',
  },
  tr: {
    new: 'Yeni sipariş',
    accepted: 'Sipariş kabul edildi',
    shipped: 'Sipariş gönderildi',
    cancelled: 'Sipariş iptal edildi',
    code: 'Sipariş onay kodu',
  },
} as const;
export const codeSubject = (locale: Locale) => subjects[locale].code;

type Salon = Pick<Location, 'email' | 'defaultLocale' | 'name' | 'organizationId'>;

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
        }[order.locale]
      : subjects[order.locale][order.status];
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
      data: { orderId: order.id, recipient: order.email, locale: order.locale, subject, text },
    });
  if (order.status === 'new') await queueSalonMail(tx, order.id, salon);
}

/** Names nothing but the salon's own order. */
async function queueSalonMail(tx: Prisma.TransactionClient, orderId: string, salon: Salon) {
  const recipient =
    salon.email ??
    (
      await tx.membership.findFirst({
        where: { organizationId: salon.organizationId, role: 'owner', status: 'active' },
        select: { user: { select: { email: true } } },
        orderBy: { createdAt: 'asc' },
      })
    )?.user.email;
  if (!recipient) return;
  const subject = subjects[salon.defaultLocale].new;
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

@Injectable()
export class ShippingMail implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running = false;
  private readonly logger = new Logger(ShippingMail.name);
  constructor(
    private readonly db: PrismaService,
    private readonly mail: MailService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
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
  async flush() {
    if (this.running) return;
    this.running = true;
    try {
      for (let i = 0; i < 30; i++) {
        const [claim] = await this.db.$queryRaw<
          { id: string }[]
        >`UPDATE shop_order_mail SET next_attempt_at = now() + interval '5 minutes'
          WHERE id = (SELECT id FROM shop_order_mail WHERE next_attempt_at <= now()
                      ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED)
          RETURNING id`;
        if (!claim) break;
        const row = await this.db.shopOrderMail.findUniqueOrThrow({ where: { id: claim.id } });
        try {
          await this.mail.sendWithDeadline(
            { to: row.recipient, subject: row.subject, text: row.text, lang: row.locale },
            { idempotencyKey: row.id },
          );
        } catch {
          // ShopOrderMail has no attempt counter. UUIDv7 stores the enqueue time in
          // its first 48 bits, so the retry window survives restarts and worker changes.
          const queuedAt = Number.parseInt(row.id.slice(0, 13).replace('-', ''), 16);
          if (Date.now() - queuedAt >= 60 * 60_000) {
            // Keep the failed letter for inspection, outside the automatic queue.
            await this.db.shopOrderMail.updateMany({
              where: { id: row.id, nextAttemptAt: row.nextAttemptAt },
              data: { nextAttemptAt: new Date('9999-12-31T00:00:00Z') },
            });
            this.logger.error('Shipping email retry window exhausted');
          } else {
            // The claim already schedules the next attempt in five minutes.
            this.logger.warn('Shipping email delivery will retry');
          }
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
