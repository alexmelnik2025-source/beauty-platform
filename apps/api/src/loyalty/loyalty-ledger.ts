import { randomBytes } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../common/app-exception';
import { daysBetween, instantToLocal, isoWeekday, localToday } from '../scheduling/time';
import {
  bonusAllocation,
  bonusExpiry,
  couponExpiry,
  splitBonuses,
  type BonusVisit,
} from './salon-bonuses';
import { withBonus } from './loyalty-bonus';
import { tierBonus, tierStatus } from './loyalty-tiers';
import type {
  LoyaltyCoupon,
  LoyaltyProgram,
  LoyaltyReward,
  Prisma,
} from '../generated/prisma/client';

/** Monetary amounts are integer grosze. Round a visit's cashback down to a whole grosz. */
export function earnAmount(
  program: { cashbackPercent: number },
  servicePercent: number | undefined,
  serviceGrosze: number,
  productGrosze = 0,
): number {
  return Math.floor(
    (serviceGrosze * (servicePercent ?? program.cashbackPercent) +
      productGrosze * program.cashbackPercent) /
      100,
  );
}

/** UUIDv7 (time-ordered), like the ids Prisma creates, for the one row inserted with raw SQL. */
export function uuidV7(): string {
  const bytes = randomBytes(16);
  bytes.writeUIntBE(Date.now(), 0, 6);
  bytes[6] = 0x70 | (bytes[6]! & 0x0f);
  bytes[8] = 0x80 | (bytes[8]! & 0x3f);
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Letters and digits that cannot be mixed up when read aloud or typed (no 0/O, 1/I/L). */
export const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

/** A coupon code the client shows at the salon, e.g. "K7QM-4XTB" (31^8 ≈ 850 billion codes). */
export function couponCode(): string {
  const bytes = randomBytes(8);
  const chars = [...bytes].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]!);
  return `${chars.slice(0, 4).join('')}-${chars.slice(4).join('')}`;
}

/** Ledger keys of "Refer a friend" rewards: "referral:<the friend's visit>:<n>". */
export const REFERRAL_KEY = 'referral:';
export const referralKey = (appointmentId: string): string => `${REFERRAL_KEY}${appointmentId}:`;
/** The note of a reward entry, so that the salon's history says what the bonuses were for. */
export const REFERRAL_NOTE = 'Refer a friend';
/**
 * The outbox row of the push "your friend came" (owner 26.12.2026), written with the reward
 * itself: key "referral_reward:<the reward's ledger entry>", so one push per credit.
 */
export const REFERRAL_REWARD = 'referral_reward';
export type ReferralRewardPayload = {
  /** The reward's entry in the ledger. */
  transactionId: string;
  /** Where the friend's visit was: the salon's name in the push. */
  locationId: string;
};

export const notEnough = (): AppException =>
  new AppException(
    HttpStatus.CONFLICT,
    'LOYALTY_NOT_ENOUGH',
    'There are not enough available salon bonuses',
  );

type RedeemProgram = Pick<LoyaltyProgram, 'id' | 'organizationId'>;

/**
 * Owner's rule (30.11.2026): stamps and points are earned only for a visit booked in the client
 * app by a signed-in client: `Appointment.bookedInApp`, which only the server sets — when the hold
 * is confirmed at `POST /v1/client/holds/:id/confirm` with a client app session (clientType
 * "mobile"), or when the waiting list books for an entry joined from such a session. The hold's
 * `channel` (even "app") is sent by the client itself and only feeds "Skąd przyszli": it never
 * earns. The booking page (signed in or not), the email code, a QR code, the salon's own site,
 * the catalogue, a phone call or a visit the salon wrote down earn nothing.
 */
export function earnsLoyalty(booked: { bookedInApp: boolean } | null | undefined): boolean {
  return booked?.bookedInApp === true;
}

export interface PaidVisit {
  id: string;
  organizationId: string;
  serviceId: string;
  customerId: string | null;
  priceGrosze: number;
  productGrosze?: number;
}

type Credit = { order: number; remaining: number; deadline: number; reversed: boolean };
type Portion = { credit: Credit; amount: number };

/**
 * Reconstruct which grants funded each payment. A debit can only spend credits already
 * issued at that point, earliest deadline first (oldest first on ties). A refund puts the
 * same portions back with their original deadlines, without moving later payments.
 */
async function creditHistory(db: Prisma.TransactionClient, accountId: string) {
  const entries = await db.loyaltyTransaction.findMany({
    where: { accountId },
    select: {
      id: true,
      type: true,
      points: true,
      expiresAt: true,
      reversesId: true,
      originalAccountId: true,
      dedupeKey: true,
    },
    // UUIDv7 is assigned at insertion under the account lock. PostgreSQL's now() is
    // the transaction start, which can precede another writer that got the lock first.
    orderBy: { id: 'asc' },
  });
  const credits = new Map<string, Credit>();
  const payments = new Map<string, Portion[]>();
  // Replay each wallet independently until its transfer. Combining the rows by date
  // alone would let an old debit spend another card's earlier-expiring grant.
  const wallets = new Map<string, Credit[]>();
  let active: Credit[] = [];
  // Most credits arrive in deadline order. Insert restored credit back in its original place.
  function activate(credit: Credit) {
    let index = active.length;
    while (index > 0) {
      const previous = active[index - 1]!;
      if (
        previous.deadline < credit.deadline ||
        (previous.deadline === credit.deadline && previous.order < credit.order)
      )
        break;
      index--;
    }
    active.splice(index, 0, credit);
  }
  /** Takes an amount from the open credits, the earliest deadline first. */
  function take(needed: number): Portion[] {
    const portions: Portion[] = [];
    while (needed > 0 && active.length) {
      const credit = active[0]!;
      const amount = Math.min(needed, credit.remaining);
      if (amount) portions.push({ credit, amount });
      credit.remaining -= amount;
      needed -= amount;
      if (!credit.remaining) active.shift();
    }
    return portions;
  }

  for (const entry of entries) {
    const { id, type, points, expiresAt, reversesId } = entry;
    const wallet = entry.originalAccountId ?? accountId;
    active = wallets.get(wallet) ?? [];
    wallets.set(wallet, active);
    if (entry.dedupeKey.startsWith('merge-out:')) continue;
    if (entry.dedupeKey.startsWith('merge-in:')) {
      const from = entry.dedupeKey.slice('merge-in:'.length);
      for (const credit of wallets.get(from) ?? []) if (credit.remaining) activate(credit);
      wallets.delete(from);
      continue;
    }
    if (type === 'reverse' && reversesId) {
      const original = credits.get(reversesId);
      if (original) {
        // Entries written before credits were told apart could take more than was left of
        // this one: the difference came from the client's other bonuses.
        const own = Math.min(original.remaining, -points);
        original.remaining -= own;
        original.reversed = true;
        take(-points - own);
      } else {
        for (const { credit, amount } of payments.get(reversesId) ?? []) {
          if (credit.reversed) continue;
          if (!credit.remaining) activate(credit);
          credit.remaining += amount;
        }
        payments.delete(reversesId);
      }
    } else if (points > 0) {
      const credit = {
        order: credits.size,
        remaining: points,
        deadline: expiresAt?.getTime() ?? Infinity,
        reversed: false,
      };
      credits.set(id, credit);
      activate(credit);
    } else {
      const portions = take(-points);
      if (type === 'redeem') payments.set(id, portions);
    }
  }
  return { credits, payments };
}

/** Cumulative unspent credit due by the given instant, capped at the available balance. */
export async function creditDueBy(
  db: Prisma.TransactionClient,
  accountId: string,
  balance: number,
  at: Date,
): Promise<number> {
  if (balance <= 0) return 0;
  const expired = await db.loyaltyTransaction.findFirst({
    where: { accountId, expiresAt: { lte: at }, points: { gt: 0 } },
    select: { id: true },
  });
  if (!expired) return 0;
  const { credits } = await creditHistory(db, accountId);
  let due = 0;
  for (const credit of credits.values()) {
    if (credit.deadline <= at.getTime()) due += credit.remaining;
  }
  return Math.min(balance, due);
}

/**
 * What of the available balance goes off next, and when: the whole local day of the salon together,
 * counted as in the warning email (loyalty-expiry.service). null = nothing has an end date.
 */
export async function nextExpiry(
  db: Prisma.TransactionClient,
  accountId: string,
  /** balance − reserved, in hundredths. */
  balance: number,
  now: Date,
  timeZone: string,
): Promise<{ grosze: number; date: string } | null> {
  if (balance <= 0) return null;
  const { credits } = await creditHistory(db, accountId);
  const dated = [...credits.values()]
    .filter((c) => c.remaining > 0 && Number.isFinite(c.deadline))
    .sort((a, b) => a.deadline - b.deadline);
  // Already past ones are no longer shown in the balance.
  let due = 0;
  for (const c of dated) if (c.deadline <= now.getTime()) due += c.remaining;
  const before = Math.min(balance, due);
  const first = dated.find((c) => c.deadline > now.getTime());
  if (!first || before >= balance) return null;
  const date = localToday(first.deadline, timeZone);
  for (const c of dated)
    if (c.deadline > now.getTime() && localToday(c.deadline, timeZone) === date) due += c.remaining;
  return { grosze: Math.min(balance, due) - before, date };
}

/**
 * The only code that changes loyalty balances. Always runs inside the caller's
 * transaction, together with the change of the visit itself, and locks the
 * client's account row, so two requests can never take the balance below zero
 * (the database CHECK constraint is the last line of defence).
 */
@Injectable()
export class LoyaltyLedger {
  /** Caller holds both customer rows and their visits. Lock balances before reading any of them. */
  async mergeAccounts(
    tx: Prisma.TransactionClient,
    sourceId: string,
    targetId: string,
    actorUserId: string,
  ) {
    await tx.$queryRaw`SELECT id FROM loyalty_account
      WHERE customer_id IN (${sourceId}::uuid, ${targetId}::uuid) ORDER BY id FOR UPDATE`;
    const accounts = await tx.loyaltyAccount.findMany({
      where: { customerId: { in: [sourceId, targetId] } },
    });
    for (const source of accounts.filter((a) => a.customerId === sourceId)) {
      const target = accounts.find(
        (a) =>
          a.customerId === targetId &&
          a.programId === source.programId &&
          a.currency === source.currency,
      );
      if (!target) {
        await tx.loyaltyAccount.update({
          where: { id: source.id },
          data: { customerId: targetId },
        });
        continue;
      }
      const updated = await tx.loyaltyAccount.update({
        where: { id: target.id },
        data: {
          balance: { increment: source.balance },
          lifetimeEarned: { increment: source.lifetimeEarned },
          reservedGrosze: { increment: source.reservedGrosze },
        },
      });
      // Both legs remain visible. Neither is a new grant or a purchase.
      await tx.loyaltyTransaction.createMany({
        data: [
          {
            accountId: source.id,
            type: 'adjust',
            points: -source.balance,
            balanceAfter: 0,
            actorUserId,
            dedupeKey: 'merge-out:' + source.id,
          },
          {
            accountId: target.id,
            type: 'adjust',
            points: source.balance,
            balanceAfter: updated.balance,
            actorUserId,
            dedupeKey: 'merge-in:' + source.id,
          },
        ],
      });
      await tx.$executeRaw`UPDATE loyalty_transaction
        SET original_account_id = coalesce(original_account_id, account_id), account_id = ${target.id}::uuid
        WHERE account_id = ${source.id}::uuid`;
      await tx.loyaltyCoupon.updateMany({
        where: { accountId: source.id },
        data: { accountId: target.id },
      });
      await tx.loyaltyAccount.delete({ where: { id: source.id } });
    }
  }

  /**
   * Cashback in hundredths of the branch's currency for a visit just marked as paid. Returns what was earned (0 = nothing,
   * also for every visit not booked in the client app — see `earnsLoyalty`).
   */
  async earnForVisit(
    tx: Prisma.TransactionClient,
    visit: PaidVisit,
    actorUserId: string,
  ): Promise<number> {
    if (!visit.customerId) return 0;
    const booked = await tx.appointment.findUnique({
      where: { id: visit.id, customerId: visit.customerId },
      select: {
        bookedInApp: true,
        location: { select: { currency: true } },
        customer: { select: { anonymizedAt: true } },
      },
    });
    if (!booked?.customer || booked.customer.anonymizedAt) return 0;
    if (!earnsLoyalty(booked)) return 0;
    const program = await tx.loyaltyProgram.findUnique({
      where: { organizationId: visit.organizationId },
      include: {
        earnRules: { where: { serviceId: visit.serviceId } },
        bonusRules: true,
        tiers: true,
      },
    });
    if (!program?.enabled) return 0;
    const base = earnAmount(
      program,
      program.earnRules[0]?.points,
      visit.priceGrosze,
      visit.productGrosze,
    );
    let points = base;
    let bonusNote: string | null = null;
    if (base > 0 && program.bonusRules.length > 0) {
      // Task 19: the specialist and the weekday of the visit in the salon's time zone.
      const appointment = await tx.appointment.findUniqueOrThrow({
        where: { id: visit.id },
        select: { staffId: true, startAt: true, location: { select: { timezone: true } } },
      });
      const zone = appointment.location.timezone;
      const date = instantToLocal(appointment.startAt.getTime(), zone).date;
      // Task 19c: rules for clients who come back within N days need the previous paid visit.
      let daysSincePrevious: number | null = null;
      if (program.bonusRules.some((r) => r.withinDays !== null)) {
        const previous = await tx.appointment.findFirst({
          where: {
            id: { not: visit.id },
            customerId: visit.customerId,
            location: { organizationId: visit.organizationId },
            paidAt: { not: null },
            startAt: { lt: appointment.startAt },
          },
          orderBy: { startAt: 'desc' },
          select: { startAt: true },
        });
        if (previous) {
          daysSincePrevious = daysBetween(
            instantToLocal(previous.startAt.getTime(), zone).date,
            date,
          );
        }
      }
      const bonus = withBonus(
        base,
        program.bonusRules.map((r) => ({ ...r, extraPoints: r.extraPoints * 100 })),
        {
          staffId: appointment.staffId,
          weekday: isoWeekday(date),
          daysSincePrevious,
        },
      );
      points = bonus.points;
      if (bonus.rule) bonusNote = `${bonus.rule.name}: ${base} → ${points}`;
    }
    if (points <= 0) return 0;

    const { currency } = booked.location;
    // Owner 16.12.2026: a tier may give more bonuses. It never adds to a bonus rule: the client
    // gets the better of the two. The tier is the one held before this visit.
    if (program.tiers.some((tier) => tier.bonusTenths > 10)) {
      const now = new Date();
      const tier = (await tierStatus(tx, program, visit.customerId, now, currency, visit.id))
        ?.current;
      const more = tierBonus(base, tier?.bonusTenths ?? 10);
      if (tier && more > points) {
        points = more;
        bonusNote = `${tier.name}: ${base} → ${points}`;
      }
    }
    const account = await this.lockedAccount(tx, program.id, visit.customerId, currency);
    // Earned again after a refund: a new key, but never two earns for one payment.
    const earlier = await tx.loyaltyTransaction.count({
      where: { appointmentId: visit.id, type: 'earn' },
    });
    const updated = await tx.loyaltyAccount.update({
      where: { id: account.id },
      data: { balance: { increment: points }, lifetimeEarned: { increment: points } },
    });
    const expiresAt = bonusExpiry(program.validityMonths);
    await tx.loyaltyTransaction.create({
      data: {
        accountId: account.id,
        type: 'earn',
        points,
        balanceAfter: updated.balance,
        appointmentId: visit.id,
        dedupeKey: `earn:${visit.id}:${earlier}`,
        expiresAt,
        actorUserId,
        note: bonusNote,
      },
    });
    return points;
  }

  async availableForVisit(db: Prisma.TransactionClient, visit: BonusVisit): Promise<number> {
    const amount = await this.allocationForVisit(db, visit);
    return amount.service + amount.products;
  }

  /** How much of the client's bonuses may pay for the service of this visit and for its products. */
  async allocationForVisit(db: Prisma.TransactionClient, visit: BonusVisit) {
    const none = { service: 0, products: 0 };
    if (!visit.customerId) return none;
    const account = await db.loyaltyAccount.findFirst({
      where: {
        customerId: visit.customerId,
        currency: visit.location.currency,
        program: { organizationId: visit.location.organizationId, enabled: true },
      },
      include: { program: true },
    });
    if (!account || !account.balance) return none;
    const available = account.balance - account.reservedGrosze;
    const expired = await this.dueBy(db, account.id, available, new Date());
    return bonusAllocation(db, visit, account.program, available - expired);
  }

  /** Caller holds the appointment row. Only the authenticated client's salon account funds a hold. */
  async reserve(
    tx: Prisma.TransactionClient,
    visit: BonusVisit & { reservedBonusGrosze: number },
    request: number | 'reprice',
  ) {
    let previous = visit.reservedBonusGrosze;
    if (previous === request) return;
    // The branch keeps this currency until the reservation is saved.
    const [place] = await tx.$queryRaw<{ currency: string }[]>`
      SELECT currency FROM location
      WHERE id = (SELECT location_id FROM appointment WHERE id = ${visit.id}::uuid) FOR SHARE`;
    const currency = place!.currency;
    if (previous > 0 && (await this.reservedOn(tx, visit)).currency !== currency) {
      await this.settleReservation(tx, visit, false);
      if (request === 'reprice' || request === 0) return;
      previous = 0;
    }
    let amount = request === 'reprice' ? previous : request;
    const program = await tx.loyaltyProgram.findUnique({
      where: { organizationId: visit.location.organizationId },
    });
    if (!program || !visit.customerId) throw notEnough();
    const account = await this.lockedAccount(tx, program.id, visit.customerId, currency);
    if (amount > 0) {
      const expired = await this.expireDue(tx, account.id);
      const allocation = await bonusAllocation(
        tx,
        visit,
        program,
        account.balance + previous - expired,
      );
      if (request === 'reprice') amount = Math.min(previous, allocation.service);
      else if (amount > allocation.service) throw notEnough();
      if (amount === previous) return;
    }
    await tx.loyaltyAccount.update({
      where: { id: account.id },
      data: { reservedGrosze: { increment: amount - previous } },
    });
    await tx.appointment.update({ where: { id: visit.id }, data: { reservedBonusGrosze: amount } });
    if (previous > amount) await this.expireDue(tx, account.id);
  }

  /** The visit got a new price: its reservation is cut to what may still pay for the service. */
  async repriceReservation(
    tx: Prisma.TransactionClient,
    visit: BonusVisit & { reservedBonusGrosze: number },
    price: Pick<BonusVisit, 'priceGrosze' | 'discountGrosze'>,
  ): Promise<void> {
    if (!visit.reservedBonusGrosze) return;
    // Releasing the whole hold first would expire even the part still owed for this visit.
    await this.reserve(tx, { ...visit, ...price }, 'reprice');
  }

  /**
   * The account that holds a visit's reservation: in the branch's currency, or in the one the
   * branch had before. Bonuses in another currency cannot pay for the visit any more.
   */
  private async reservedOn(
    tx: Prisma.TransactionClient,
    visit: BonusVisit & { reservedBonusGrosze: number },
  ) {
    const accounts = await tx.loyaltyAccount.findMany({
      where: {
        customerId: visit.customerId!,
        program: { organizationId: visit.location.organizationId },
        reservedGrosze: { gte: visit.reservedBonusGrosze },
      },
      select: { id: true, currency: true },
      orderBy: { createdAt: 'asc' },
    });
    const own = accounts.find((a) => a.currency === visit.location.currency) ?? accounts[0];
    if (!own) throw new Error('No account holds the reserved bonuses');
    return own;
  }

  /** A reservation is a promise at booking time, even if the program changes before the visit. */
  async settleReservation(
    tx: Prisma.TransactionClient,
    visit: BonusVisit & { reservedBonusGrosze: number },
    came: boolean,
  ) {
    const amount = visit.reservedBonusGrosze;
    if (!amount) return;
    const account = await this.reservedOn(tx, visit);
    const spend = came && account.currency === visit.location.currency;
    const updated = await tx.loyaltyAccount.update({
      where: { id: account.id, reservedGrosze: { gte: amount } },
      data: {
        reservedGrosze: { decrement: amount },
        ...(spend ? { balance: { decrement: amount } } : {}),
      },
    });
    await tx.appointment.update({
      where: { id: visit.id },
      data: { reservedBonusGrosze: 0, ...(spend ? { bonusServiceGrosze: amount } : {}) },
    });
    if (!spend) {
      await this.expireDue(tx, account.id);
      return;
    }
    await tx.loyaltyTransaction.create({
      data: {
        accountId: account.id,
        appointmentId: visit.id,
        type: 'redeem',
        points: -amount,
        balanceAfter: updated.balance,
        dedupeKey: 'reservation:' + visit.id,
      },
    });
  }

  /** The caller already holds the visit lock. Reprice the quote under the salon account lock. */
  async payWithBonuses(
    tx: Prisma.TransactionClient,
    visit: BonusVisit,
    requested: number,
    actorUserId: string,
  ) {
    const program = await tx.loyaltyProgram.findUnique({
      where: { organizationId: visit.location.organizationId },
    });
    if (!program?.enabled || !visit.customerId) throw notEnough();
    const { currency } = visit.location;
    const account = await this.lockedAccount(tx, program.id, visit.customerId, currency);
    const expired = await this.expireDue(tx, account.id);
    const available = await bonusAllocation(tx, visit, program, account.balance - expired);
    if (requested > available.service + available.products) throw notEnough();
    const updated = await tx.loyaltyAccount.update({
      where: { id: account.id },
      data: { balance: { decrement: requested } },
    });
    await tx.loyaltyTransaction.create({
      data: {
        accountId: account.id,
        appointmentId: visit.id,
        type: 'redeem',
        points: -requested,
        balanceAfter: updated.balance,
        dedupeKey: `payment:${visit.id}:${uuidV7()}`,
        actorUserId,
      },
    });
    const payment = splitBonuses(requested, available.service);
    await tx.appointment.update({ where: { id: visit.id }, data: payment });
    return payment;
  }

  async refundBonuses(tx: Prisma.TransactionClient, appointmentId: string, actorUserId: string) {
    const spend = await tx.loyaltyTransaction.findFirst({
      where: { appointmentId, type: 'redeem', reversedBy: null },
    });
    if (!spend) return;
    await this.restorePayment(tx, spend, actorUserId);
  }

  private async restorePayment(
    tx: Prisma.TransactionClient,
    spend: { id: string; accountId: string; appointmentId: string | null; points: number },
    actorUserId: string,
    note?: string,
  ) {
    await tx.$queryRaw`SELECT id FROM loyalty_account WHERE id = ${spend.accountId}::uuid FOR UPDATE`;
    const { payments } = await creditHistory(tx, spend.accountId);
    // If both visits were refunded, the original cashback no longer exists.
    const cancelled = (payments.get(spend.id) ?? []).reduce(
      (sum, part) => sum + (part.credit.reversed ? part.amount : 0),
      0,
    );
    const points = -spend.points - cancelled;
    const updated = await tx.loyaltyAccount.update({
      where: { id: spend.accountId },
      data: { balance: { increment: points } },
    });
    await tx.loyaltyTransaction.create({
      data: {
        accountId: spend.accountId,
        appointmentId: spend.appointmentId,
        type: 'reverse',
        points,
        balanceAfter: updated.balance,
        reversesId: spend.id,
        dedupeKey: `reverse:${spend.id}`,
        actorUserId,
        note: note ?? null,
      },
    });
    await this.expireDue(tx, spend.accountId);
  }

  /**
   * Takes back what a visit earned (refund, "did not come"). If part of it was already
   * spent, expired or is held for a visit, only what is left of it is taken: other bonuses
   * stay, the balance never goes below zero, and the note says how much was not taken back.
   * Returns how much was taken (0 = there was nothing to take back).
   */
  async reverseForVisit(
    tx: Prisma.TransactionClient,
    appointmentId: string,
    actorUserId: string,
  ): Promise<number> {
    const earn = await tx.loyaltyTransaction.findFirst({
      where: { appointmentId, type: 'earn', reversedBy: null },
      orderBy: { createdAt: 'desc' },
    });
    if (!earn) return 0;
    const [locked] = await tx.$queryRaw<{ balance: number }[]>`
      SELECT balance - reserved_grosze AS balance FROM loyalty_account WHERE id = ${earn.accountId}::uuid FOR UPDATE`;
    const { credits } = await creditHistory(tx, earn.accountId);
    const taken = Math.min(credits.get(earn.id)?.remaining ?? 0, locked?.balance ?? 0);
    const updated = await tx.loyaltyAccount.update({
      where: { id: earn.accountId },
      data: { balance: { decrement: taken }, lifetimeEarned: { decrement: earn.points } },
    });
    await tx.loyaltyTransaction.create({
      data: {
        accountId: earn.accountId,
        type: 'reverse',
        points: -taken,
        balanceAfter: updated.balance,
        appointmentId,
        reversesId: earn.id,
        dedupeKey: `reverse:${earn.id}`,
        actorUserId,
        note:
          taken < earn.points
            ? `${earn.points - taken} of ${earn.points} were already spent, expired or reserved`
            : null,
      },
    });
    return taken;
  }

  /**
   * "Refer a friend": the friend's visit is paid, so the client whose code is on it gets the
   * reward promised at booking, as salon bonuses valid like earned ones. Exactly once per payment:
   * the account row is locked before looking for an earlier entry, and the ledger key is unique.
   * The entry carries no visit: the client must not see what the friend came for.
   */
  async rewardReferral(
    tx: Prisma.TransactionClient,
    appointmentId: string,
    actorUserId: string | null,
  ): Promise<number> {
    const visit = await tx.appointment.findUnique({
      where: { id: appointmentId },
      select: {
        customerId: true,
        status: true,
        paidAt: true,
        referralRewardGrosze: true,
        referralCode: { select: { customerId: true, organizationId: true } },
        locationId: true,
        location: { select: { currency: true } },
      },
    });
    const points = visit?.referralRewardGrosze ?? 0;
    const code = visit?.referralCode;
    if (!visit || !code || points <= 0) return 0;
    if (visit.status !== 'completed' || !visit.paidAt) return 0;
    if (code.customerId === visit.customerId) return 0;
    const program = await tx.loyaltyProgram.findUnique({
      where: { organizationId: code.organizationId },
    });
    if (!program?.enabled) return 0;
    const { currency } = visit.location;
    const account = await this.lockedAccount(tx, program.id, code.customerId, currency);
    const key = referralKey(appointmentId);
    const earlier = await tx.loyaltyTransaction.findMany({
      // In any currency: the branch may have had another one when this was paid before.
      where: {
        account: { programId: program.id, customerId: code.customerId },
        dedupeKey: { startsWith: key },
      },
      select: { reversedBy: { select: { id: true } } },
    });
    // Paid again after a refund: a new key, but never two rewards for one payment.
    if (earlier.some((entry) => !entry.reversedBy)) return 0;
    const updated = await tx.loyaltyAccount.update({
      where: { id: account.id },
      data: { balance: { increment: points } },
    });
    const reward = await tx.loyaltyTransaction.create({
      data: {
        accountId: account.id,
        type: 'earn',
        points,
        balanceAfter: updated.balance,
        dedupeKey: key + earlier.length,
        expiresAt: bonusExpiry(program.validityMonths),
        actorUserId,
        note: REFERRAL_NOTE,
      },
    });
    // The push to the client's phone is queued with the credit: both are saved or neither is.
    const payload: ReferralRewardPayload = {
      transactionId: reward.id,
      locationId: visit.locationId,
    };
    await tx.notificationOutbox.create({
      data: { type: REFERRAL_REWARD, dedupeKey: `${REFERRAL_REWARD}:${reward.id}`, payload },
    });
    return points;
  }

  /** The friend's payment is undone: the reward is taken back like a visit's own cashback. */
  async reverseReferral(
    tx: Prisma.TransactionClient,
    appointmentId: string,
    actorUserId: string | null,
  ): Promise<number> {
    const visit = await tx.appointment.findUnique({
      where: { id: appointmentId },
      select: {
        referralRewardGrosze: true,
        referralCode: { select: { customerId: true, organizationId: true } },
      },
    });
    const code = visit?.referralCode;
    if (!code || visit.referralRewardGrosze === null) return 0;
    const reward = await tx.loyaltyTransaction.findFirst({
      where: {
        account: { customerId: code.customerId, program: { organizationId: code.organizationId } },
        dedupeKey: { startsWith: referralKey(appointmentId) },
        reversedBy: null,
      },
    });
    if (!reward) return 0;
    const [locked] = await tx.$queryRaw<{ balance: number }[]>`
      SELECT balance - reserved_grosze AS balance FROM loyalty_account WHERE id = ${reward.accountId}::uuid FOR UPDATE`;
    // Like a visit's cashback: only what is left of the reward itself, not other bonuses.
    const { credits } = await creditHistory(tx, reward.accountId);
    const taken = Math.min(credits.get(reward.id)?.remaining ?? 0, locked?.balance ?? 0);
    const updated = await tx.loyaltyAccount.update({
      where: { id: reward.accountId },
      data: { balance: { decrement: taken } },
    });
    await tx.loyaltyTransaction.create({
      data: {
        accountId: reward.accountId,
        type: 'reverse',
        points: -taken,
        balanceAfter: updated.balance,
        reversesId: reward.id,
        dedupeKey: `reverse:${reward.id}`,
        actorUserId,
        note:
          taken < reward.points
            ? `${reward.points - taken} of ${reward.points} were already spent, expired or reserved`
            : null,
      },
    });
    return taken;
  }

  /**
   * Legacy coupon exchange charges only its quoted cost. The locked account keeps its remaining bonuses.
   */
  async redeem(
    tx: Prisma.TransactionClient,
    program: RedeemProgram,
    customerId: string,
    currency: string,
    reward: LoyaltyReward,
    actorUserId: string | null,
  ): Promise<LoyaltyCoupon> {
    const account = await this.lockedAccount(tx, program.id, customerId, currency);
    const expired = await this.expireDue(tx, account.id);
    if (account.balance - expired < reward.cost) throw notEnough();
    const taken = reward.cost;
    const updated = await tx.loyaltyAccount.update({
      where: { id: account.id },
      data: { balance: { decrement: taken } },
    });
    const couponId = uuidV7();
    const redeem = await tx.loyaltyTransaction.create({
      data: {
        accountId: account.id,
        type: 'redeem',
        points: -taken,
        balanceAfter: updated.balance,
        dedupeKey: `redeem:${couponId}`,
        actorUserId,
        note: reward.name,
      },
    });
    let expiresAt: Date | null = null;
    if (reward.couponValidityDays !== null) {
      // Exchanges are organization-wide. Use the same branch as bonus expiry reminders.
      const location = await tx.location.findFirst({
        where: { organizationId: program.organizationId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { timezone: true },
      });
      expiresAt = couponExpiry(
        reward.couponValidityDays,
        location?.timezone ?? 'Europe/Warsaw',
        redeem.createdAt.getTime(),
      );
    }
    return tx.loyaltyCoupon.create({
      data: {
        id: couponId,
        accountId: account.id,
        rewardId: reward.id,
        code: couponCode(),
        name: reward.name,
        kind: reward.kind,
        discountPercent: reward.discountPercent,
        freeServiceId: reward.freeServiceId,
        serviceIds: reward.serviceIds,
        cost: taken,
        redeemTransactionId: redeem.id,
        expiresAt,
      },
    });
  }

  /**
   * Withdraws an unused coupon: what it cost goes back to the client (a "reverse" of
   * the exchange). Returns null when the coupon is no longer active or the version is old.
   */
  async cancelCoupon(
    tx: Prisma.TransactionClient,
    coupon: Pick<LoyaltyCoupon, 'id' | 'accountId' | 'redeemTransactionId' | 'name'>,
    version: number,
    actorUserId: string,
  ): Promise<LoyaltyCoupon | null> {
    await tx.$queryRaw`SELECT id FROM loyalty_account WHERE id = ${coupon.accountId}::uuid FOR UPDATE`;
    const changed = await tx.loyaltyCoupon.updateMany({
      where: { id: coupon.id, status: 'active', version },
      data: {
        status: 'cancelled',
        cancelledAt: new Date(),
        cancelledByUserId: actorUserId,
        version: { increment: 1 },
      },
    });
    if (changed.count !== 1) return null;
    if (!coupon.redeemTransactionId)
      return tx.loyaltyCoupon.findUniqueOrThrow({ where: { id: coupon.id } });
    const redeem = await tx.loyaltyTransaction.findUniqueOrThrow({
      where: { id: coupon.redeemTransactionId, accountId: coupon.accountId, type: 'redeem' },
    });
    await this.restorePayment(tx, redeem, actorUserId, `${coupon.name}: coupon cancelled`);
    return tx.loyaltyCoupon.findUniqueOrThrow({ where: { id: coupon.id } });
  }

  /**
   * A manual correction by the owner or manager, always with a reason. Added points
   * get the program's validity like earned ones; the balance may not go below zero.
   * "Earned in total" does not change: it counts only what visits brought.
   */
  async adjust(
    tx: Prisma.TransactionClient,
    program: Pick<LoyaltyProgram, 'id' | 'validityMonths'>,
    customerId: string,
    currency: string,
    points: number,
    reason: string,
    actorUserId: string,
  ): Promise<void> {
    const account = await this.lockedAccount(tx, program.id, customerId, currency);
    if (account.balance + points < 0) throw notEnough();
    const updated = await tx.loyaltyAccount.update({
      where: { id: account.id },
      data: { balance: { increment: points } },
    });
    await tx.loyaltyTransaction.create({
      data: {
        accountId: account.id,
        type: 'adjust',
        points,
        balanceAfter: updated.balance,
        dedupeKey: `adjust:${uuidV7()}`,
        expiresAt: points > 0 ? bonusExpiry(program.validityMonths) : null,
        actorUserId,
        note: reason,
      },
    });
  }

  /**
   * Expire only unspent credit, leaving the amount promised to booked visits intact. An erased card
   * has nobody to spend it: what comes back to it (a payment undone, a visit that did not take
   * place) goes at once.
   */
  async expireDue(
    tx: Prisma.TransactionClient,
    accountId: string,
    now = new Date(),
  ): Promise<number> {
    const [locked] = await tx.$queryRaw<{ balance: number; erased: boolean }[]>`
      SELECT a.balance - a.reserved_grosze AS balance, c.anonymized_at IS NOT NULL AS erased
      FROM loyalty_account a JOIN customer c ON c.id = a.customer_id
      WHERE a.id = ${accountId}::uuid FOR UPDATE OF a`;
    const balance = locked?.balance ?? 0;
    const due = locked?.erased ? balance : await this.dueBy(tx, accountId, balance, now);
    if (due <= 0) return 0;
    const updated = await tx.loyaltyAccount.update({
      where: { id: accountId },
      data: { balance: { decrement: due } },
    });
    const count = await tx.loyaltyTransaction.count({ where: { accountId, type: 'expire' } });
    await tx.loyaltyTransaction.create({
      data: {
        accountId,
        type: 'expire',
        points: -due,
        balanceAfter: updated.balance,
        dedupeKey: `expire:${accountId}:${count}`,
        actorUserId: null,
      },
    });
    return due;
  }

  /**
   * The client deleted their account: everything not held for a visit that took place and is not
   * closed yet goes, as one entry, so that the salon's sums stay right. Coupons cannot be used any
   * more; what they cost was spent when they were taken.
   */
  async forfeit(tx: Prisma.TransactionClient, customerId: string): Promise<void> {
    const accounts = await tx.$queryRaw<{ id: string; points: number }[]>`
      SELECT id::text AS id, balance - reserved_grosze AS points FROM loyalty_account
      WHERE customer_id = ${customerId}::uuid ORDER BY id FOR UPDATE`;
    for (const { id, points } of accounts) {
      await tx.loyaltyCoupon.updateMany({
        where: { accountId: id, status: 'active' },
        data: { status: 'cancelled', cancelledAt: new Date(), version: { increment: 1 } },
      });
      if (points <= 0) continue;
      const updated = await tx.loyaltyAccount.update({
        where: { id },
        data: { balance: { decrement: points } },
      });
      await tx.loyaltyTransaction.create({
        data: {
          accountId: id,
          type: 'expire',
          points: -points,
          balanceAfter: updated.balance,
          dedupeKey: `forfeit:${id}:${uuidV7()}`,
          note: 'Account deleted by the client',
        },
      });
    }
  }

  /** See `creditDueBy`. */
  dueBy(
    db: Prisma.TransactionClient,
    accountId: string,
    balance: number,
    at: Date,
  ): Promise<number> {
    return creditDueBy(db, accountId, balance, at);
  }

  /** The client's account in this currency, created on first use, with its row locked. */
  private async lockedAccount(
    tx: Prisma.TransactionClient,
    programId: string,
    customerId: string,
    currency: string,
  ): Promise<{ id: string; balance: number }> {
    // ON CONFLICT: two first visits of a client at the same moment create one account
    // (an error would abort the whole transaction, so it cannot be caught and retried).
    await tx.$executeRaw`
      INSERT INTO loyalty_account (id, program_id, customer_id, currency, updated_at)
      VALUES (${uuidV7()}::uuid, ${programId}::uuid, ${customerId}::uuid, ${currency}, now())
      ON CONFLICT (program_id, customer_id, currency) DO NOTHING`;
    const [row] = await tx.$queryRaw<{ id: string; balance: number }[]>`
      SELECT id::text AS id, balance - reserved_grosze AS balance FROM loyalty_account
      WHERE program_id = ${programId}::uuid AND customer_id = ${customerId}::uuid
        AND currency = ${currency}
      FOR UPDATE`;
    if (!row) throw new Error('Loyalty account was not created');
    return row;
  }
}
