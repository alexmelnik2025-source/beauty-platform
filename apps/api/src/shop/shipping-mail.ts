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
  lt: {
    new: 'Naujas užsakymas',
    accepted: 'Užsakymas priimtas',
    shipped: 'Užsakymas išsiųstas',
    cancelled: 'Užsakymas atšauktas',
    code: 'Užsakymo patvirtinimo kodas',
  },
  de: {
    new: 'Neue Bestellung',
    accepted: 'Bestellung angenommen',
    shipped: 'Bestellung versandt',
    cancelled: 'Bestellung storniert',
    code: 'Bestätigungscode für die Bestellung',
  },
  fr: {
    new: 'Nouvelle commande',
    accepted: 'Commande acceptée',
    shipped: 'Commande expédiée',
    cancelled: 'Commande annulée',
    code: 'Code de confirmation de la commande',
  },
  es: {
    new: 'Nuevo pedido',
    accepted: 'Pedido aceptado',
    shipped: 'Pedido enviado',
    cancelled: 'Pedido cancelado',
    code: 'Código de confirmación del pedido',
  },
  it: {
    new: 'Nuovo ordine',
    accepted: 'Ordine accettato',
    shipped: 'Ordine spedito',
    cancelled: 'Ordine annullato',
    code: 'Codice di conferma dell’ordine',
  },
  pt: {
    new: 'Nova encomenda',
    accepted: 'Encomenda aceite',
    shipped: 'Encomenda enviada',
    cancelled: 'Encomenda cancelada',
    code: 'Código de confirmação da encomenda',
  },
  lv: {
    new: 'Jauns pasūtījums',
    accepted: 'Pasūtījums pieņemts',
    shipped: 'Pasūtījums nosūtīts',
    cancelled: 'Pasūtījums atcelts',
    code: 'Pasūtījuma apstiprinājuma kods',
  },
  et: {
    new: 'Uus tellimus',
    accepted: 'Tellimus on vastu võetud',
    shipped: 'Tellimus on saadetud',
    cancelled: 'Tellimus on tühistatud',
    code: 'Tellimuse kinnituskood',
  },
  cs: {
    new: 'Nová objednávka',
    accepted: 'Objednávka přijata',
    shipped: 'Objednávka odeslána',
    cancelled: 'Objednávka zrušena',
    code: 'Potvrzovací kód objednávky',
  },
  sk: {
    new: 'Nová objednávka',
    accepted: 'Objednávka prijatá',
    shipped: 'Objednávka odoslaná',
    cancelled: 'Objednávka zrušená',
    code: 'Kód na potvrdenie objednávky',
  },
  nl: {
    new: 'Nieuwe bestelling',
    accepted: 'Bestelling geaccepteerd',
    shipped: 'Bestelling verzonden',
    cancelled: 'Bestelling geannuleerd',
    code: 'Bevestigingscode voor de bestelling',
  },
  ro: {
    new: 'Comandă nouă',
    accepted: 'Comandă acceptată',
    shipped: 'Comandă expediată',
    cancelled: 'Comandă anulată',
    code: 'Codul de confirmare a comenzii',
  },
  bg: {
    new: 'Нова поръчка',
    accepted: 'Поръчката е приета',
    shipped: 'Поръчката е изпратена',
    cancelled: 'Поръчката е отменена',
    code: 'Код за потвърждение на поръчката',
  },
  hr: {
    new: 'Nova narudžba',
    accepted: 'Narudžba je prihvaćena',
    shipped: 'Narudžba je poslana',
    cancelled: 'Narudžba je otkazana',
    code: 'Kod za potvrdu narudžbe',
  },
  sl: {
    new: 'Novo naročilo',
    accepted: 'Naročilo je sprejeto',
    shipped: 'Naročilo je poslano',
    cancelled: 'Naročilo je preklicano',
    code: 'Koda za potrditev naročila',
  },
  da: {
    new: 'Ny ordre',
    accepted: 'Ordren er accepteret',
    shipped: 'Ordren er sendt',
    cancelled: 'Ordren er annulleret',
    code: 'Bekræftelseskode til ordren',
  },
  sv: {
    new: 'Ny beställning',
    accepted: 'Beställningen är mottagen',
    shipped: 'Beställningen är skickad',
    cancelled: 'Beställningen är avbruten',
    code: 'Bekräftelsekod för beställningen',
  },
  fi: {
    new: 'Uusi tilaus',
    accepted: 'Tilaus hyväksytty',
    shipped: 'Tilaus lähetetty',
    cancelled: 'Tilaus peruttu',
    code: 'Tilauksen vahvistuskoodi',
  },
  el: {
    new: 'Νέα παραγγελία',
    accepted: 'Η παραγγελία έγινε δεκτή',
    shipped: 'Η παραγγελία στάλθηκε',
    cancelled: 'Η παραγγελία ακυρώθηκε',
    code: 'Κωδικός επιβεβαίωσης παραγγελίας',
  },
  hu: {
    new: 'Új rendelés',
    accepted: 'Rendelés elfogadva',
    shipped: 'Rendelés feladva',
    cancelled: 'Rendelés törölve',
    code: 'A rendelés megerősítő kódja',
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
          lt: 'Paruošta atsiimti',
          de: 'Zur Abholung bereit',
          fr: 'Prête à être retirée',
          es: 'Listo para recoger',
          it: 'Pronto per il ritiro',
          pt: 'Pronta para levantamento',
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
                        AND id >= ${oldestId(Date.now())}::uuid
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
