import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { HttpStatus, Injectable } from '@nestjs/common';
import { CustomerPrivacyService } from '../booking/customer-privacy.service';
import { PublicBookingService } from '../booking/public-booking.service';
import { BookingBansService, isBan } from '../cancellation-guard/booking-bans.service';
import { AppException } from '../common/app-exception';
import { hashToken } from '../common/crypto';
import { sameText } from '../common/same-text';
import { isWriteConflict } from '../common/serializable';
import { Prisma } from '../generated/prisma/client';
import { bonusBranch } from '../loyalty/bonus-currency';
import { availableBalance } from '../loyalty/loyalty-expiry.service';
import { LoyaltyLedger } from '../loyalty/loyalty-ledger';
import { PrismaService } from '../prisma/prisma.service';
import { localToday } from '../scheduling/time';
import { orderNumber } from '../shop/order-link';
import { ShippingService } from '../shop/shipping.service';
import { dateString, statusOf } from '../vouchers/vouchers.service';
import type {
  AccountDeletedResponse,
  AccountDeletionPreview,
  DeleteAccountInput,
} from './account-deletion.responses';
import { notSignedIn } from './client-session';
import { ClientService, type ClientAuth } from './client.service';

type Tx = Prisma.TransactionClient;

/** A sign-in this recent already proves that it is the same person. */
const RECENT_MS = 5 * 60_000;
const REPEAT_MS = 24 * 60 * 60_000;
const ATTEMPTS = 5;
/** The salon may forget to mark a parcel as received: it does not hold the account for ever. */
const ON_ITS_WAY_MS = 30 * 24 * 60 * 60_000;
/** Somebody changed a visit or a card at the same moment: all of it starts again. */
const RETRIED = new Set([
  'CUSTOMER_ANONYMIZED',
  'CUSTOMER_HAS_UPCOMING_VISITS',
  'VERSION_CONFLICT',
  'TOO_LATE_TO_CHANGE',
  'VOUCHER_CANCELLED',
]);

const changed = () =>
  new AppException(
    HttpStatus.CONFLICT,
    'ACCOUNT_CHANGED',
    'Something in the account changed: show the client what will be deleted again',
  );
const conflict = new Error('A card was made while the account was being deleted');

const notFinished = {
  in: ['new', 'accepted', 'shipped'],
} satisfies Prisma.EnumShopOrderStatusFilter;

/**
 * "Delete account" (owner 01.01.2027). The client is their confirmed e-mail: only cards with that
 * e-mail are theirs, never those that share a phone number. Every card is erased by the salon's own
 * routine; the account and everything that hangs on it goes last. One transaction: all or nothing.
 */
@Injectable()
export class AccountDeletionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clients: ClientService,
    private readonly booking: PublicBookingService,
    private readonly privacy: CustomerPrivacyService,
    private readonly ledger: LoyaltyLedger,
    private readonly shipping: ShippingService,
    private readonly bans: BookingBansService,
  ) {}

  async preview(auth: ClientAuth): Promise<AccountDeletionPreview> {
    const session = await this.prisma.clientSession.findUnique({ where: { id: auth.sessionId } });
    if (!session) throw notSignedIn();
    const { preview } = await this.contents(this.prisma, auth);
    return {
      email: auth.email,
      codeRequired: !isRecent(session.createdAt),
      revision: revisionOf(preview),
      ...preview,
    };
  }

  async remove(
    token: string | undefined,
    input: DeleteAccountInput,
  ): Promise<AccountDeletedResponse> {
    if (!token) throw notSignedIn();
    const repeat = { scope: `client-deletion:${hashToken(token)}`, key: 'delete' };
    const auth = await this.clients.authenticate(token);
    if (!auth) return this.answered(repeat);
    const session = await this.prisma.clientSession.findUnique({ where: { id: auth.sessionId } });
    if (!session) return this.answered(repeat);

    let useCode: ((tx: Tx) => Promise<void>) | null = null;
    if (!isRecent(session.createdAt)) {
      if (!input.code) {
        throw new AppException(
          HttpStatus.FORBIDDEN,
          'CONFIRMATION_REQUIRED',
          'Confirm with a code from the email that it is you',
        );
      }
      useCode = await this.clients.checkCode(auth.email, input.code);
    }

    for (let attempt = 1; ; attempt += 1) {
      try {
        const done = await this.prisma.$transaction(
          (tx) => this.removeIn(tx, auth, input.revision, useCode, repeat),
          { maxWait: 10_000, timeout: 60_000 },
        );
        // The same request sent twice at once: the other one has deleted the account.
        return done ?? (await this.answered(repeat));
      } catch (error) {
        const again =
          error === conflict ||
          isWriteConflict(error) ||
          (error instanceof AppException && RETRIED.has(error.code));
        if (!again) throw error;
        if (attempt >= ATTEMPTS) throw changed();
        await sleep(Math.random() * 20 * 2 ** attempt);
      }
    }
  }

  private async answered(where: { scope: string; key: string }): Promise<AccountDeletedResponse> {
    const row = await this.prisma.idempotencyKey.findUnique({ where: { scope_key: where } });
    if (!row || row.expiresAt.getTime() <= Date.now()) throw notSignedIn();
    return row.responseBody as unknown as AccountDeletedResponse;
  }

  /** Null when the account is gone already. */
  private async removeIn(
    tx: Tx,
    auth: ClientAuth,
    revision: string,
    useCode: ((tx: Tx) => Promise<void>) | null,
    repeat: { scope: string; key: string },
  ): Promise<AccountDeletedResponse | null> {
    const { email, personId } = auth;
    // A signed-in booking or waiting-list place holds this row too (`keepAccount`): it is either
    // finished and seen below, or refused after the account is gone.
    const person = await tx.$queryRaw<unknown[]>`
      SELECT id FROM person WHERE id = ${personId}::uuid FOR UPDATE`;
    if (!person.length) return null;
    await useCode?.(tx);

    // The locks of a payment or a cancellation, in their order: visits, cards, orders.
    await tx.$executeRaw`SELECT a.id FROM appointment a JOIN customer c ON c.id = a.customer_id
      WHERE c.email = ${email} AND c.anonymized_at IS NULL AND a.status IN ('confirmed', 'completed')
      ORDER BY a.id FOR NO KEY UPDATE OF a`;
    await tx.$executeRaw`SELECT id FROM customer
      WHERE email = ${email} AND anonymized_at IS NULL ORDER BY id FOR UPDATE`;
    await tx.$executeRaw`SELECT id FROM shop_order
      WHERE (person_id = ${personId}::uuid OR lower(email) = ${email})
        AND status IN ('new', 'accepted', 'shipped') ORDER BY id FOR UPDATE`;

    const { preview, visits, cards, orders, products } = await this.contents(tx, auth);
    if (preview.blockers.length > 0) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'ACCOUNT_DELETION_BLOCKED',
        'Finish the visit or receive the order first',
      );
    }
    if (revisionOf(preview) !== revision) throw changed();

    for (const visit of visits) await this.booking.cancelIn(tx, visit, undefined, true);
    await tx.productReservation.updateMany({
      where: { id: { in: products.map((p) => p.id) }, status: 'reserved' },
      data: { status: 'cancelled' },
    });
    for (const order of orders) await this.shipping.cancelForClient(tx, order.id, order.location);

    for (const card of cards) {
      await this.ledger.forfeit(tx, card.id);
      await this.bans.keep(tx, card, email);
      // The salon's own erasure, with the owner's right to it: the client asks for it directly.
      const salon = { organizationId: card.organizationId, role: 'owner' as const };
      await this.privacy.erase(tx, salon, null, card.id, { version: card.version });
    }
    // Salons where there is no card, only an order, a voucher or a place on the waiting list.
    for (const id of await this.otherOrganizations(tx, auth, cards)) {
      await this.privacy.eraseContact(tx, id, email);
    }
    await this.forgetHolds(tx, email);
    await tx.clientLoginCode.deleteMany({ where: { email } });
    await tx.idempotencyKey.deleteMany({
      where: { scope: { startsWith: `client:${personId} ` } },
    });
    // A time confirmed from an e-mail link meanwhile can have made a card that was not seen above.
    if (await tx.customer.count({ where: { email, anonymizedAt: null } })) throw conflict;
    // Takes the sessions, push devices, favourites, basket and market choice with it.
    await tx.person.delete({ where: { id: personId } });

    const deleted = { visits: preview.visits.map(({ customerName: _, ...visit }) => visit) };
    await tx.idempotencyKey.create({
      data: {
        ...repeat,
        requestHash: '',
        completed: true,
        responseBody: deleted,
        expiresAt: new Date(Date.now() + REPEAT_MS),
      },
    });
    return deleted;
  }

  /** Times held with this e-mail and not confirmed yet, in any salon. */
  private async forgetHolds(tx: Tx, email: string): Promise<void> {
    await tx.$executeRaw`DELETE FROM verification_code WHERE lower(email) = lower(${email})`;
    await tx.$executeRaw`UPDATE appointment SET hold_contact = NULL,
        status = CASE WHEN status = 'held' THEN 'expired' ELSE status END
      WHERE customer_id IS NULL AND status IN ('held', 'expired')
        AND lower(hold_contact->>'email') = lower(${email})`;
  }

  private async otherOrganizations(
    tx: Tx,
    { personId, email }: ClientAuth,
    cards: { organizationId: string }[],
  ): Promise<string[]> {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT DISTINCT l.organization_id::text AS id FROM location l JOIN (
        SELECT location_id FROM shop_order WHERE person_id = ${personId}::uuid OR lower(email) = ${email}
        UNION SELECT location_id FROM shop_order_code WHERE lower(email) = ${email}
        UNION SELECT location_id FROM gift_voucher WHERE person_id = ${personId}::uuid
        UNION SELECT location_id FROM gift_voucher_order WHERE person_id = ${personId}::uuid
        UNION SELECT location_id FROM waitlist_entry WHERE lower(email) = ${email}
      ) x ON x.location_id = l.id ORDER BY id`;
    const erased = new Set(cards.map((c) => c.organizationId));
    return rows.map((r) => r.id).filter((id) => !erased.has(id));
  }

  /**
   * Cards with another name than the client's own: the salon may have typed this e-mail for a
   * relative. The own name is that of the card changed last with a visit the client booked online;
   * while there is none, nobody knows it and every card says its name.
   */
  private async otherNames(db: Tx, email: string, cards: { id: string; name: string }[]) {
    const own = await db.customer.findFirst({
      where: { email, anonymizedAt: null, appointments: { some: { source: 'online' } } },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      select: { name: true },
    });
    const plain = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();
    return new Map(
      cards
        .filter((c) => !own || plain(c.name) !== plain(own.name))
        .map((c) => [c.id, c.name] as const),
    );
  }

  /** What the account holds now: the screen shows it, and the deletion works through the same rows. */
  private async contents(db: Tx, { personId, email }: ClientAuth) {
    const now = new Date();
    const cards = await db.customer.findMany({
      where: { email, anonymizedAt: null },
      orderBy: { id: 'asc' },
      select: {
        id: true,
        organizationId: true,
        version: true,
        name: true,
        guardRule: true,
        organization: {
          select: {
            locations: { select: { name: true, currency: true }, orderBy: { createdAt: 'asc' } },
          },
        },
        loyaltyAccounts: {
          orderBy: { id: 'asc' },
          include: {
            coupons: {
              where: {
                status: 'active',
                OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
              },
              orderBy: { createdAt: 'asc' },
            },
          },
        },
      },
    });
    const customerId = { in: cards.map((c) => c.id) };
    const ahead = await db.appointment.findMany({
      where: { customerId, status: 'confirmed', endAt: { gt: now } },
      include: {
        location: true,
        service: { select: { name: true } },
        voucherUses: {
          where: { undoneAt: null, checkout: false, voucher: { cancelledAt: null } },
          select: { voucherId: true, amountGrosze: true },
        },
      },
      orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
    });
    const visits = ahead.filter((v) => v.startAt > now);
    const products = await db.productReservation.findMany({
      where: { status: 'reserved', appointment: { customerId, status: 'completed' } },
      select: {
        id: true,
        name: true,
        quantity: true,
        appointment: { select: { location: { select: { name: true } } } },
      },
      orderBy: { id: 'asc' },
    });
    const open = await db.shopOrder.findMany({
      // Also ordered as a guest: the address was confirmed with a code, and its contact goes too.
      where: { OR: [{ personId }, { email: sameText(email) }], status: notFinished },
      include: { location: true },
      orderBy: { id: 'asc' },
    });
    const orders = open.filter((o) => o.status !== 'shipped');
    const voucherOrders = await db.giftVoucherOrder.findMany({
      where: { personId, status: 'waiting', expiresAt: { gt: now } },
      include: { location: { select: { name: true, currency: true } } },
      orderBy: { id: 'asc' },
    });
    const waitlist = (
      await db.waitlistEntry.findMany({
        where: { email, status: { in: ['waiting', 'notified', 'offered'] } },
        include: {
          location: { select: { name: true, timezone: true } },
          service: { select: { name: true } },
        },
        orderBy: [{ date: 'asc' }, { id: 'asc' }],
      })
    ).filter((e) => dateString(e.date) >= localToday(now.getTime(), e.location.timezone));

    // Money given back by the visits cancelled below counts already.
    const refunds = new Map<string, number>();
    for (const { voucherId, amountGrosze } of visits.flatMap((v) => v.voucherUses)) {
      refunds.set(voucherId, (refunds.get(voucherId) ?? 0) + amountGrosze);
    }
    const vouchers = (
      await db.giftVoucher.findMany({
        where: { personId },
        include: { location: { select: { name: true, currency: true, timezone: true } } },
        orderBy: { id: 'asc' },
      })
    )
      .map((v) => ({ ...v, balanceGrosze: v.balanceGrosze + (refunds.get(v.id) ?? 0) }))
      .filter((v) => statusOf(v, localToday(now.getTime(), v.location.timezone)) === 'active');

    const bonuses: AccountDeletionPreview['bonuses'] = [];
    const coupons: AccountDeletionPreview['coupons'] = [];
    for (const card of cards) {
      for (const account of card.loyaltyAccounts) {
        const held = visits
          .filter((v) => v.customerId === card.id && v.location.currency === account.currency)
          .reduce((sum, v) => sum + v.reservedBonusGrosze, 0);
        const amountGrosze = await availableBalance(
          db,
          this.ledger,
          { ...account, reservedGrosze: account.reservedGrosze - held },
          now,
        );
        const branch = bonusBranch(card.organization.locations, account.currency);
        const salonName = branch?.name ?? '';
        if (amountGrosze > 0) bonuses.push({ salonName, amountGrosze, currency: account.currency });
        coupons.push(...account.coupons.map((c) => ({ salonName, name: c.name })));
      }
    }

    const others = await this.otherNames(db, email, cards);
    const ban =
      cards.some((c) => isBan(c.guardRule)) || (await this.bans.ofClient(email, db)).length > 0;
    const preview = {
      blockers: [
        ...ahead
          .filter((v) => v.startAt <= now)
          .map((v) => ({
            kind: 'visit_in_progress' as const,
            salonName: v.location.name,
            name: v.service.name,
          })),
        ...open
          .filter(
            (o) =>
              o.status === 'shipped' &&
              now.getTime() - (o.shippedAt ?? o.createdAt).getTime() < ON_ITS_WAY_MS,
          )
          .map((o) => ({
            kind: 'order_shipped' as const,
            salonName: o.location.name,
            name: orderNumber(o.id),
          })),
      ],
      bonuses,
      coupons,
      vouchers: vouchers.map((v) => ({
        id: v.id,
        salonName: v.location.name,
        code: v.code,
        balanceGrosze: v.balanceGrosze,
        currency: v.location.currency,
        validUntil: v.validUntil ? dateString(v.validUntil) : null,
      })),
      visits: visits.map((v) => ({
        id: v.id,
        salonName: v.location.name,
        serviceName: v.service.name,
        customerName: others.get(v.customerId!) ?? null,
        start: v.startAt.toISOString(),
        timezone: v.location.timezone,
      })),
      orders: orders.map((o) => ({
        id: o.id,
        salonName: o.location.name,
        number: orderNumber(o.id),
      })),
      products: products.map((p) => ({
        salonName: p.appointment.location.name,
        name: p.name,
        quantity: p.quantity,
      })),
      voucherOrders: voucherOrders.map((o) => ({
        salonName: o.location.name,
        amountGrosze: o.amountGrosze,
        currency: o.location.currency,
      })),
      waitlist: waitlist.map((e) => ({
        salonName: e.location.name,
        serviceName: e.service.name,
        date: dateString(e.date),
      })),
      banKept: ban,
    };
    return { preview, visits, cards, orders, products };
  }
}

const isRecent = (createdAt: Date) => Date.now() - createdAt.getTime() < RECENT_MS;

const revisionOf = (preview: object): string =>
  createHash('sha256').update(JSON.stringify(preview)).digest('hex').slice(0, 32);
