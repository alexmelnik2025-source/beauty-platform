import { notSignedIn } from '../client/client-session';
import { retryDeadlock } from '../common/serializable';
import { randomInt } from 'node:crypto';
import { safeError } from '../common/safe-error';
import {
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { voucherPaidPushText } from '../client-push/client-push.texts';
import { ClientPushService } from '../client-push/client-push.service';
import { AppException, notFound } from '../common/app-exception';
import type { MembershipContext } from '../common/request-context';
import { APP_CONFIG, type AppConfig } from '../config/config';
import type { GiftVoucherOrder, Location, Prisma } from '../generated/prisma/client';
import { LocationAccessService } from '../organizations/location-access.service';
import { PrismaService } from '../prisma/prisma.service';
import { PUBLIC_REVIEW_WHERE, TOOK_PLACE_WHERE } from '../reviews/took-place';
import { instantToLocal, localToday } from '../scheduling/time';
import { alertAboutVoucherOrder } from '../staff-alerts/voucher-order-alerts';
import {
  DEFAULT_VOUCHER_SETTINGS,
  MAX_WAITING_ORDERS,
  ORDER_DAYS,
  VALID_MONTHS,
  voucherOffer,
  type ClientVoucherOrderResponse,
  type CreateVoucherOrderInput,
  type PayVoucherOrderInput,
  type UpdateVoucherSettingsInput,
  type VoucherOrderListResponse,
  type VoucherOrderResponse,
  type VoucherSalonListResponse,
  type VoucherSettingsResponse,
} from './voucher-orders.schemas';
import { neverExpires } from './us-gift-cards';
import { VouchersService } from './vouchers.service';

type Tx = Prisma.TransactionClient;
type Client = { personId: string; email: string };
type OrderPlace = Pick<Location, 'name' | 'currency' | 'timezone'>;

const DAY_MS = 86_400_000;
/** The card of a gift goes when the order will never become a voucher. */
const NO_CARD = { giftTo: null, giftMessage: null, giftFrom: null };

const conflict = (code: string, message: string) =>
  new AppException(HttpStatus.CONFLICT, code, message);

/** The last day of a voucher paid for on `date`: the same day a year later (29.02 → 28.02). */
export function validThrough(date: string): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const month = m - 1 + VALID_MONTHS;
  const lastDay = new Date(Date.UTC(y, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, month, Math.min(d, lastDay))).toISOString().slice(0, 10);
}

export function toClientOrder(
  o: GiftVoucherOrder & { location: OrderPlace },
): ClientVoucherOrderResponse {
  const { timezone, name, currency } = o.location;
  const day = (at: Date) => instantToLocal(at.getTime(), timezone).date;
  return {
    id: o.id,
    salonName: name,
    number: o.number,
    amountGrosze: o.amountGrosze,
    currency,
    gift: o.giftTo ? { to: o.giftTo, message: o.giftMessage, from: o.giftFrom } : null,
    status: o.status,
    createdDate: day(o.createdAt),
    expiresDate: day(o.expiresAt),
  };
}

function toSalonOrder(o: GiftVoucherOrder, timezone: string): VoucherOrderResponse {
  const { date, time } = instantToLocal(o.createdAt.getTime(), timezone);
  return {
    id: o.id,
    number: o.number,
    clientName: o.buyerName,
    amountGrosze: o.amountGrosze,
    gift: o.gift,
    date,
    time,
    status: o.status,
  };
}

/**
 * Gift vouchers ordered in the client app and paid at the salon (owner 27.12.2026). Every change
 * of an order holds its row, so paying, cancelling and expiring at the same moment never both
 * happen. The money is taken by the usual sale of a voucher (`VouchersService.record`), in the
 * same transaction, so it is in the till of that day exactly once.
 */
@Injectable()
export class VoucherOrdersService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('VoucherOrders');
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
    private readonly vouchers: VouchersService,
    private readonly push: ClientPushService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** Once an hour, like the other housekeeping timers; off where the outbox timer is off (tests). */
  onModuleInit(): void {
    if (this.config.OUTBOX_POLL_MS > 0) {
      this.timer = setInterval(() => void this.tick(), 60 * 60_000);
      this.timer.unref();
    }
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    try {
      const expired = await this.expireOverdue();
      if (expired > 0) this.logger.log(`Expired ${expired} gift voucher orders not paid for`);
    } catch (error) {
      this.logger.error('Voucher order expiry failed', safeError(error));
    }
  }

  /** Orders not paid in time are over; the number is free again. */
  async expireOverdue(now = new Date()): Promise<number> {
    const { count } = await this.prisma.giftVoucherOrder.updateMany({
      where: { status: 'waiting', expiresAt: { lte: now } },
      data: { status: 'expired', closedAt: now, ...NO_CARD },
    });
    return count;
  }

  // ── The salon ───────────────────────────────────────────

  async settings(m: MembershipContext, locationId: string): Promise<VoucherSettingsResponse> {
    await this.access.writable(m, locationId);
    const row = await this.prisma.giftVoucherSettings.findUnique({ where: { locationId } });
    const { enabled, presetsGrosze, minGrosze, maxGrosze } = row ?? DEFAULT_VOUCHER_SETTINGS;
    return { enabled, presetsGrosze, minGrosze, maxGrosze };
  }

  async saveSettings(
    m: MembershipContext,
    locationId: string,
    input: UpdateVoucherSettingsInput,
  ): Promise<VoucherSettingsResponse> {
    await this.access.writable(m, locationId);
    await this.prisma.giftVoucherSettings.upsert({
      where: { locationId },
      create: { locationId, ...input },
      update: input,
    });
    return this.settings(m, locationId);
  }

  async waiting(m: MembershipContext, locationId: string): Promise<VoucherOrderListResponse> {
    const location = await this.access.writable(m, locationId, 'sellVouchers');
    const rows = await this.prisma.giftVoucherOrder.findMany({
      where: { locationId, status: 'waiting', expiresAt: { gt: new Date() } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return {
      currency: location.currency,
      orders: rows.map((o) => toSalonOrder(o, location.timezone)),
    };
  }

  /** "Opłacone": the voucher is made, active and in the buyer's account from this moment. */
  async pay(
    m: MembershipContext,
    userId: string,
    locationId: string,
    orderId: string,
    input: PayVoucherOrderInput,
  ): Promise<VoucherOrderResponse> {
    const location = await this.access.writable(m, locationId, 'sellVouchers');
    const paid = await this.vouchers.withNewCode((code) =>
      retryDeadlock(this.prisma, async (tx) => {
        await this.lock(tx, { id: orderId, locationId });
        const order = await tx.giftVoucherOrder.findUniqueOrThrow({ where: { id: orderId } });
        // The wait for the lock may have crossed midnight or the last moment of the order.
        const now = new Date();
        if (order.status === 'paid')
          throw conflict('VOUCHER_ORDER_PAID', 'The order is already paid');
        if (order.status === 'cancelled')
          throw conflict('VOUCHER_ORDER_CANCELLED', 'The client cancelled the order');
        if (order.status === 'expired' || order.expiresAt <= now)
          throw conflict('VOUCHER_ORDER_EXPIRED', 'The order was not paid in time');
        const voucher = await this.vouchers.record(tx, code, {
          locationId,
          userId,
          amountGrosze: order.amountGrosze,
          validUntil: neverExpires(location)
            ? null
            : validThrough(localToday(now.getTime(), location.timezone)),
          recipient: order.buyerName,
          paymentMethod: input.paymentMethod,
          personId: order.personId,
          soldAt: now,
        });
        return tx.giftVoucherOrder.update({
          where: { id: orderId },
          data: { status: 'paid', closedAt: now, voucherId: voucher.id },
          include: { person: { select: { email: true, locale: true } } },
        });
      }),
    );
    if (paid.person) {
      // Best effort, after the commit and not waited for: it never holds or undoes the payment.
      void this.push.notify({
        email: paid.person.email,
        locale: paid.person.locale,
        type: 'voucher_paid',
        text: (locale) =>
          voucherPaidPushText(locale, {
            salonName: location.name,
            amountGrosze: paid.amountGrosze,
            currency: location.currency,
            gift: paid.gift,
            timeZone: location.timezone,
            neverExpires: neverExpires(location),
          }),
      });
    }
    return toSalonOrder(paid, location.timezone);
  }

  /** Holds the order until the transaction ends; someone else's does not exist (404). */
  private async lock(tx: Tx, where: Prisma.GiftVoucherOrderWhereInput & { id: string }) {
    await tx.$queryRaw`SELECT id FROM gift_voucher_order WHERE id = ${where.id}::uuid FOR UPDATE`;
    if (!(await tx.giftVoucherOrder.count({ where }))) throw notFound('Gift voucher order');
  }

  // ── The client ──────────────────────────────────────────

  /** Where a client may buy from the wallet: salons they know, never an advert for others. */
  async salons(client: Client): Promise<VoucherSalonListResponse> {
    const visited: Prisma.LocationWhereInput = {
      appointments: {
        some: {
          customer: { email: client.email, anonymizedAt: null },
          endAt: { lte: new Date() },
          ...TOOK_PLACE_WHERE,
        },
      },
    };
    const sells: Prisma.LocationWhereInput = {
      onlineBookingEnabled: true,
      giftVoucherSettings: { enabled: true },
    };
    const [rows, been] = await Promise.all([
      this.prisma.location.findMany({
        where: {
          ...sells,
          OR: [visited, { clientFavorites: { some: { personId: client.personId } } }],
        },
        select: {
          id: true,
          slug: true,
          name: true,
          city: true,
          currency: true,
          country: true,
          giftVoucherSettings: true,
          reviewSettings: { select: { enabled: true } },
        },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.location.findMany({ where: { ...sells, ...visited }, select: { id: true } }),
    ]);
    const stars = await this.prisma.visitReview.groupBy({
      by: ['locationId'],
      where: {
        locationId: { in: rows.filter((l) => l.reviewSettings?.enabled).map((l) => l.id) },
        ...PUBLIC_REVIEW_WHERE,
      },
      _avg: { rating: true },
    });
    const starsOf = new Map(stars.map((row) => [row.locationId, row._avg.rating]));
    const beenTo = new Set(been.map((l) => l.id));
    return {
      items: rows.map(({ id, slug, name, city, currency, country, giftVoucherSettings }) => {
        const rating = starsOf.get(id);
        return {
          slug,
          name,
          city,
          currency,
          visited: beenTo.has(id),
          rating: rating == null ? null : Math.round(rating * 10) / 10,
          offer: voucherOffer(giftVoucherSettings, { country })!,
        };
      }),
    };
  }

  async create(
    client: Client,
    input: CreateVoucherOrderInput,
  ): Promise<ClientVoucherOrderResponse> {
    const order = await this.prisma.$transaction(async (tx) => {
      // One order of this client at a time, so the limit below cannot be passed by two at once.
      const account = await tx.$queryRaw<unknown[]>`
        SELECT id FROM person WHERE id = ${client.personId}::uuid FOR UPDATE`;
      // Deleted after the request was let in.
      if (!account.length) throw notSignedIn();
      const location = await tx.location.findFirst({
        where: { slug: input.slug.toLowerCase(), onlineBookingEnabled: true },
        include: { giftVoucherSettings: true },
      });
      const offer = location && voucherOffer(location.giftVoucherSettings, location);
      if (!location || !offer) throw notFound('Salon');
      const { amountGrosze } = input;
      if (
        !offer.presetsGrosze.includes(amountGrosze) &&
        (amountGrosze < offer.minGrosze || amountGrosze > offer.maxGrosze)
      ) {
        throw new AppException(
          HttpStatus.BAD_REQUEST,
          'VOUCHER_AMOUNT',
          'The salon does not sell vouchers for this amount',
        );
      }
      const now = new Date();
      const waiting = { locationId: location.id, status: 'waiting' as const };
      const mine = await tx.giftVoucherOrder.count({
        where: { ...waiting, personId: client.personId, expiresAt: { gt: now } },
      });
      if (mine >= MAX_WAITING_ORDERS) {
        throw conflict(
          'VOUCHER_ORDERS_LIMIT',
          `At most ${MAX_WAITING_ORDERS} unpaid gift voucher orders in one salon`,
        );
      }
      const created = await tx.giftVoucherOrder.create({
        data: {
          locationId: location.id,
          personId: client.personId,
          number: await this.freeNumber(tx, location.id),
          amountGrosze,
          buyerName: await this.buyerName(tx, client, location.organizationId, input.buyerName),
          gift: !!input.gift,
          giftTo: input.gift?.to ?? null,
          giftMessage: input.gift?.message ?? null,
          giftFrom: input.gift?.from ?? null,
          createdAt: now,
          expiresAt: new Date(now.getTime() + ORDER_DAYS * DAY_MS),
        },
        include: { location: true },
      });
      await alertAboutVoucherOrder(tx, created, location);
      return created;
    });
    return toClientOrder(order);
  }

  /** Four digits that no waiting order of the salon has (five when those run out). */
  private async freeNumber(tx: Tx, locationId: string): Promise<number> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`voucher-order:${locationId}`}, 0))`;
    for (let attempt = 0; ; attempt++) {
      const number = attempt < 20 ? randomInt(1_000, 10_000) : randomInt(10_000, 1_000_000);
      const taken = await tx.giftVoucherOrder.count({
        where: { locationId, number, status: 'waiting' },
      });
      if (!taken) return number;
    }
  }

  /** The name the salon knows the client by, else the one typed, else from their latest card. */
  private async buyerName(
    tx: Tx,
    client: Client,
    organizationId: string,
    typed: string | undefined,
  ): Promise<string> {
    const card = (where: Prisma.CustomerWhereInput) =>
      tx.customer.findFirst({
        where: { email: client.email, anonymizedAt: null, name: { not: '' }, ...where },
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        select: { name: true },
      });
    const name = (await card({ organizationId }))?.name ?? typed ?? (await card({}))?.name;
    if (name) return name;
    throw new AppException(
      HttpStatus.BAD_REQUEST,
      'VOUCHER_NAME_REQUIRED',
      'Tell the salon your name: send buyerName',
    );
  }

  /** Cancelling again changes nothing. A paid one is a voucher already → 409. */
  async cancel(client: Client, orderId: string): Promise<ClientVoucherOrderResponse> {
    return this.prisma.$transaction(async (tx) => {
      await this.lock(tx, { id: orderId, personId: client.personId });
      const order = await tx.giftVoucherOrder.findUniqueOrThrow({
        where: { id: orderId },
        include: { location: true },
      });
      if (order.status === 'paid')
        throw conflict('VOUCHER_ORDER_PAID', 'The order is already paid');
      if (order.status !== 'waiting') return toClientOrder(order);
      return toClientOrder(
        await tx.giftVoucherOrder.update({
          where: { id: orderId },
          data: { status: 'cancelled', closedAt: new Date(), ...NO_CARD },
          include: { location: true },
        }),
      );
    });
  }
}
