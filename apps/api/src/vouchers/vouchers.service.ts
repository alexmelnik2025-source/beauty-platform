import { randomBytes } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import { AppointmentsService } from '../booking/appointments.service';
import { checkoutLines, taxForBill } from '../booking/checkout';
import { AppException, notFound } from '../common/app-exception';
import { sumTax } from '../reports/sales-tax';
import type { MembershipContext } from '../common/request-context';
import type { GiftVoucher, Location, PaymentMethod, Prisma } from '../generated/prisma/client';
import { LocationAccessService } from '../organizations/location-access.service';
import { PrismaService } from '../prisma/prisma.service';
import type { CsvLocale } from '../reports/visits-csv';
import { addDays, instantToLocal, localToday } from '../scheduling/time';
import { retryDeadlock } from '../common/serializable';
import { linkVoucherToVisitClient } from './voucher-owner';
import { cashOutBelowGrosze, neverExpires } from './us-gift-cards';
import { voucherUsesCsv, vouchersCsv } from './vouchers-csv';
import type {
  CashOutGiftVoucherInput,
  CreateGiftVoucherInput,
  GiftVoucherDetailsResponse,
  GiftVoucherListResponse,
  GiftVoucherResponse,
  PublicGiftVoucherResponse,
  RedeemGiftVoucherInput,
  UpdateGiftVoucherInput,
  VisitVoucherBalanceResponse,
  VisitVoucherPaymentsResponse,
} from './vouchers.schemas';

/** Letters and digits that cannot be confused when read aloud or typed (no 0/O, 1/I/L). */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;

export function newVoucherCode(): string {
  let code = '';
  while (code.length < CODE_LENGTH) {
    for (const byte of randomBytes(16)) {
      // 248 = the largest multiple of 31 below 256: every letter equally likely.
      if (byte < 248 && code.length < CODE_LENGTH) code += CODE_ALPHABET[byte % 31];
    }
  }
  return code;
}

const dateValue = (date: string): Date => new Date(`${date}T00:00:00.000Z`);
export const dateString = (date: Date): string => date.toISOString().slice(0, 10);

const isUniqueViolation = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: string }).code === 'P2002';

export function statusOf(v: GiftVoucher, today: string): GiftVoucherResponse['status'] {
  if (v.cancelledAt) return 'cancelled';
  if (v.balanceGrosze <= 0) return 'used';
  if (v.validUntil && dateString(v.validUntil) < today) return 'expired';
  return 'active';
}

export async function voucherBalance(
  db: Prisma.TransactionClient,
  location: Location,
  code: string,
): Promise<VisitVoucherBalanceResponse> {
  const voucher = await db.giftVoucher.findUnique({
    where: { locationId_code: { locationId: location.id, code } },
  });
  if (!voucher) throw notFound('Gift voucher');
  return {
    balanceGrosze: voucher.balanceGrosze,
    validUntil: voucher.validUntil ? dateString(voucher.validUntil) : null,
    status: statusOf(voucher, localToday(Date.now(), location.timezone)),
  };
}

/**
 * Task 490: "Bony podarunkowe" — gift vouchers the salon sells at its own till (no payment
 * systems: the money is taken as for a visit). The client pays with the voucher in parts until
 * nothing is left; every payment is written down with who and when.
 *
 * Owners and managers sell, list and cancel vouchers; staff with the right "sellVouchers" sell. Everyone in the salon may look a voucher up
 * by its code and take a payment with it (at the till). A payment is taken in one step, so two at
 * the same moment never use more than is left.
 */
@Injectable()
export class VouchersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
    private readonly appointments: AppointmentsService,
  ) {}

  private async names(userIds: (string | null)[]): Promise<Map<string, string>> {
    const ids = [...new Set(userIds.filter((id): id is string => id !== null))];
    if (ids.length === 0) return new Map();
    const users = await this.prisma.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true },
    });
    return new Map(users.flatMap((u) => (u.name ? [[u.id, u.name] as const] : [])));
  }

  private toVoucher(
    v: GiftVoucher,
    location: Location,
    names: Map<string, string>,
    today = localToday(Date.now(), location.timezone),
  ): GiftVoucherResponse {
    const status = statusOf(v, today);
    return {
      id: v.id,
      code: v.code,
      amountGrosze: v.amountGrosze,
      balanceGrosze: v.balanceGrosze,
      validUntil: v.validUntil ? dateString(v.validUntil) : null,
      recipient: v.recipient,
      note: v.note,
      status,
      soldDate: instantToLocal(v.createdAt.getTime(), location.timezone).date,
      soldByName: (v.createdByUserId && names.get(v.createdByUserId)) || null,
      paymentMethod: v.paymentMethod,
      cancelledAt: v.cancelledAt ? v.cancelledAt.toISOString() : null,
      ...(neverExpires(location) && { neverExpires: true as const }),
      ...(status === 'active' &&
        v.balanceGrosze < cashOutBelowGrosze(location) && { cashOutGrosze: v.balanceGrosze }),
    };
  }

  async list(m: MembershipContext, locationId: string): Promise<GiftVoucherListResponse> {
    const location = await this.access.writable(m, locationId);
    const rows = await this.prisma.giftVoucher.findMany({
      where: { locationId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    const names = await this.names(rows.map((r) => r.createdByUserId));
    const today = localToday(Date.now(), location.timezone);
    const vouchers = rows.map((r) => this.toVoucher(r, location, names, today));
    const valid = vouchers.filter((v) => v.status === 'active');
    // Task 501: the valid ones whose last day is within 30 days.
    const until = addDays(today, 30);
    const soon = valid.filter((v) => v.validUntil && v.validUntil <= until);
    return {
      vouchers,
      activeBalanceGrosze: valid.reduce((sum, v) => sum + v.balanceGrosze, 0),
      expiringSoon: {
        until,
        count: soon.length,
        balanceGrosze: soon.reduce((sum, v) => sum + v.balanceGrosze, 0),
      },
    };
  }

  /**
   * Task 494: "CSV bonów" — every voucher of the salon, oldest first, for the accountant (owners
   * and managers).
   */
  async csv(
    m: MembershipContext,
    locationId: string,
    locale: CsvLocale,
  ): Promise<{ csv: string; fileName: string }> {
    const location = await this.access.writable(m, locationId);
    const rows = await this.prisma.giftVoucher.findMany({
      where: { locationId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const names = await this.names(rows.map((r) => r.createdByUserId));
    const lines = rows.map((r) => {
      const v = this.toVoucher(r, location, names);
      return {
        code: v.code,
        soldDate: v.soldDate,
        soldBy: v.soldByName ?? '',
        recipient: v.recipient,
        amountGrosze: v.amountGrosze,
        balanceGrosze: v.balanceGrosze,
        validUntil: v.validUntil,
        neverExpires: v.neverExpires,
        status: v.status,
        note: v.note,
        paymentMethod: v.paymentMethod,
      };
    });
    const day = instantToLocal(Date.now(), location.timezone).date;
    return { csv: vouchersCsv(lines, locale), fileName: `vouchers-${location.slug}-${day}.csv` };
  }

  /**
   * Task 533: "CSV płatności bonami" — every payment with the salon's vouchers, oldest first,
   * undone ones with the day they were undone (owners and managers).
   */
  async usesCsv(
    m: MembershipContext,
    locationId: string,
    locale: CsvLocale,
  ): Promise<{ csv: string; fileName: string }> {
    const location = await this.access.writable(m, locationId);
    const uses = await this.prisma.giftVoucherUse.findMany({
      where: { voucher: { locationId } },
      include: {
        voucher: { select: { code: true, recipient: true } },
        // Task 543: the visit it paid for ("Zapłać bonem" in the visit card).
        appointment: { select: { startAt: true, staff: { select: { displayName: true } } } },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const names = await this.names(uses.map((u) => u.createdByUserId));
    const lines = uses.map((u) => {
      const at = instantToLocal(u.createdAt.getTime(), location.timezone);
      const visit = u.appointment
        ? instantToLocal(u.appointment.startAt.getTime(), location.timezone)
        : null;
      return {
        visit: visit ? `${visit.date} ${visit.time}` : null,
        visitStaff: u.appointment?.staff.displayName ?? null,
        date: at.date,
        time: at.time,
        code: u.voucher.code,
        recipient: u.voucher.recipient,
        amountGrosze: u.amountGrosze,
        note: u.note,
        cashOut: u.cashOut,
        by: (u.createdByUserId && names.get(u.createdByUserId)) || '',
        undoneDate: u.undoneAt
          ? instantToLocal(u.undoneAt.getTime(), location.timezone).date
          : null,
      };
    });
    const day = instantToLocal(Date.now(), location.timezone).date;
    return {
      csv: voucherUsesCsv(lines, locale),
      fileName: `voucher-payments-${location.slug}-${day}.csv`,
    };
  }

  async create(
    m: MembershipContext,
    userId: string,
    locationId: string,
    input: CreateGiftVoucherInput,
  ): Promise<GiftVoucherResponse> {
    const location = await this.access.writable(m, locationId, 'sellVouchers');
    // USA: a date from an older app is left out, and the answer says there is no end.
    if (neverExpires(location)) input = { ...input, validUntil: null };
    if (input.validUntil && input.validUntil < localToday(Date.now(), location.timezone)) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'VOUCHER_DATE_PAST',
        'The voucher cannot end before today',
      );
    }
    const voucher = await this.withNewCode((code) =>
      this.record(this.prisma, code, { ...input, locationId, userId }),
    );
    return this.toVoucher(voucher, location, await this.names([userId]));
  }

  /**
   * The sale itself, at the till or of a voucher ordered in the client app: this row is what the
   * day's till, reports and exports count.
   */
  record(
    db: Prisma.TransactionClient,
    code: string,
    sale: {
      locationId: string;
      userId: string;
      amountGrosze: number;
      validUntil?: string | null;
      recipient?: string | null;
      note?: string | null;
      paymentMethod?: PaymentMethod;
      /** The account of the client who bought it in the app. */
      personId?: string | null;
      soldAt?: Date;
    },
  ): Promise<GiftVoucher> {
    return db.giftVoucher.create({
      data: {
        locationId: sale.locationId,
        code,
        amountGrosze: sale.amountGrosze,
        balanceGrosze: sale.amountGrosze,
        validUntil: sale.validUntil ? dateValue(sale.validUntil) : null,
        recipient: sale.recipient ?? null,
        note: sale.note ?? null,
        paymentMethod: sale.paymentMethod ?? null,
        createdByUserId: sale.userId,
        personId: sale.personId ?? null,
        ...(sale.soldAt && { createdAt: sale.soldAt }),
      },
    });
  }

  /** Runs `sell` (a whole transaction, if it has one) with a new code, again if it was taken. */
  async withNewCode<T>(sell: (code: string) => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await sell(newVoucherCode());
      } catch (error) {
        // Two vouchers of the salon with the same code: try another (31^8 codes, very rare).
        if (!isUniqueViolation(error) || attempt >= 4) throw error;
      }
    }
  }

  private async details(
    voucher: GiftVoucher,
    location: Location,
  ): Promise<GiftVoucherDetailsResponse> {
    const uses = await this.prisma.giftVoucherUse.findMany({
      where: { voucherId: voucher.id },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    const names = await this.names([
      voucher.createdByUserId,
      ...uses.flatMap((u) => [u.createdByUserId, u.undoneByUserId]),
    ]);
    return {
      voucher: this.toVoucher(voucher, location, names),
      uses: uses.map((u) => {
        const local = instantToLocal(u.createdAt.getTime(), location.timezone);
        return {
          id: u.id,
          amountGrosze: u.amountGrosze,
          note: u.note,
          date: local.date,
          time: local.time,
          byName: (u.createdByUserId && names.get(u.createdByUserId)) || null,
          undoneDate: u.undoneAt
            ? instantToLocal(u.undoneAt.getTime(), location.timezone).date
            : null,
          undoneByName: (u.undoneByUserId && names.get(u.undoneByUserId)) || null,
          appointmentId: u.appointmentId,
          ...(u.cashOut && { cashOut: true as const }),
        };
      }),
    };
  }

  /**
   * Task 540: what was paid with gift vouchers for one visit — whoever sees the visit (the same
   * rule as its card), else 404.
   */
  async visitPayments(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
  ): Promise<VisitVoucherPaymentsResponse> {
    const location = await this.access.readable(m, locationId);
    await this.appointments.visible(m, userId, locationId, appointmentId);
    const uses = await this.prisma.giftVoucherUse.findMany({
      where: { appointmentId, voucher: { locationId } },
      include: { voucher: { select: { code: true } } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const names = await this.names(uses.map((u) => u.createdByUserId));
    return {
      payments: uses.map((u) => {
        const local = instantToLocal(u.createdAt.getTime(), location.timezone);
        return {
          id: u.id,
          voucherId: u.voucherId,
          code: u.voucher.code,
          amountGrosze: u.amountGrosze,
          date: local.date,
          time: local.time,
          byName: (u.createdByUserId && names.get(u.createdByUserId)) || null,
          undoneDate: u.undoneAt
            ? instantToLocal(u.undoneAt.getTime(), location.timezone).date
            : null,
        };
      }),
      totalGrosze: uses.reduce((sum, u) => (u.undoneAt ? sum : sum + u.amountGrosze), 0),
    };
  }

  /**
   * What is left on the voucher whose code is typed while settling a visit: for whoever may settle
   * this visit. A code of another salon is as unknown as a wrong one (404).
   */
  async visitBalance(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
    code: string,
  ): Promise<VisitVoucherBalanceResponse> {
    const location = await this.access.readable(m, locationId);
    await this.appointments.changeable(m, userId, locationId, appointmentId);
    return voucherBalance(this.prisma, location, code);
  }

  /** "Sprawdź bon": everyone in the salon, by the code the client shows (any letter case, spaces). */
  async findByCode(
    m: MembershipContext,
    locationId: string,
    code: string,
  ): Promise<GiftVoucherDetailsResponse> {
    const location = await this.access.readable(m, locationId);
    const voucher = await this.prisma.giftVoucher.findUnique({
      where: { locationId_code: { locationId, code } },
    });
    if (!voucher) throw notFound('Gift voucher');
    return this.details(voucher, location);
  }

  /**
   * Task 536: "Sprawdź bon" on the salon page — the client checks what is left. Only salons whose
   * page is public (online booking on); an unknown code and an unknown salon look the same (404).
   */
  async publicByCode(slug: string, code: string): Promise<PublicGiftVoucherResponse> {
    const location = await this.prisma.location.findUnique({ where: { slug: slug.toLowerCase() } });
    if (!location || !location.onlineBookingEnabled) throw notFound('Gift voucher');
    const voucher = await this.prisma.giftVoucher.findUnique({
      where: { locationId_code: { locationId: location.id, code } },
    });
    if (!voucher) throw notFound('Gift voucher');
    return {
      code: voucher.code,
      amountGrosze: voucher.amountGrosze,
      balanceGrosze: voucher.balanceGrosze,
      currency: location.currency,
      validUntil: voucher.validUntil ? dateString(voucher.validUntil) : null,
      ...(neverExpires(location) && { neverExpires: true as const }),
      status: statusOf(voucher, localToday(Date.now(), location.timezone)),
    };
  }

  async get(
    m: MembershipContext,
    locationId: string,
    voucherId: string,
  ): Promise<GiftVoucherDetailsResponse> {
    const location = await this.access.readable(m, locationId);
    const voucher = await this.prisma.giftVoucher.findFirst({
      where: { id: voucherId, locationId },
    });
    if (!voucher) throw notFound('Gift voucher');
    return this.details(voucher, location);
  }

  /**
   * "Zapłać bonem": takes the amount from what is left, in one step. Cancelled → 409
   * VOUCHER_CANCELLED, past its last day → 409 VOUCHER_EXPIRED, more than is left → 409
   * VOUCHER_BALANCE, for a cancelled / no-show / held visit → 409 VISIT_NOT_PAYABLE, for a visit
   * with nothing left to pay → 409 VISIT_COVERED; nothing is changed then. A visit never takes more
   * than is left to pay for it: the rest stays on the voucher, `uses` says what was taken.
   */
  async redeem(
    m: MembershipContext,
    userId: string,
    locationId: string,
    voucherId: string,
    input: RedeemGiftVoucherInput,
  ): Promise<GiftVoucherDetailsResponse> {
    const location = await this.access.readable(m, locationId);
    // Keep the permission check tied to the specialist whose visit we lock below.
    const visit = input.appointmentId
      ? await this.appointments.changeable(m, userId, locationId, input.appointmentId)
      : null;
    const after = await retryDeadlock(this.prisma, async (tx) => {
      let { amountGrosze } = input;
      if (visit) {
        const [current] = await tx.$queryRaw<{ status: string; locked: boolean }[]>`
          SELECT status, (bonus_service_grosze > 0 OR bonus_product_grosze > 0
            OR reserved_bonus_grosze > 0
            OR checkout_method IS NOT NULL) AS locked
          FROM appointment
          WHERE id = ${visit.id}::uuid AND location_id = ${locationId}::uuid
            AND staff_id = ${visit.staffId}::uuid
          FOR UPDATE`;
        if (!current) throw notFound('Appointment');
        if (current.status !== 'confirmed' && current.status !== 'completed') {
          throw new AppException(
            HttpStatus.CONFLICT,
            'VISIT_NOT_PAYABLE',
            'A gift voucher can pay only a booked or "came" visit',
          );
        }
        if (current.locked)
          throw new AppException(
            HttpStatus.CONFLICT,
            'VISIT_ALREADY_PAID',
            'Refund the bonus payment before applying a gift voucher',
          );
        // What is more than the bill stays on the voucher: the visit could not be settled with it.
        const { productsGrosze, voucherGrosze } = await checkoutLines(tx, visit.id);
        const bill = await tx.appointment.findUniqueOrThrow({ where: { id: visit.id } });
        // In the USA the sales tax is a part of the bill: what was taken, or what will be.
        const taxGrosze = bill.paidAt
          ? sumTax(bill)
          : sumTax(await taxForBill(tx, { ...bill, location }, bill, productsGrosze));
        amountGrosze = Math.min(
          amountGrosze,
          bill.priceGrosze - bill.discountGrosze + productsGrosze + taxGrosze - voucherGrosze,
        );
      }
      // A wait for either lock can cross midnight in the salon.
      const [voucher] = await tx.$queryRaw<
        Pick<GiftVoucher, 'balanceGrosze' | 'validUntil' | 'cancelledAt'>[]
      >`
        SELECT balance_grosze AS "balanceGrosze", valid_until AS "validUntil", cancelled_at AS "cancelledAt"
        FROM gift_voucher WHERE id = ${voucherId}::uuid AND location_id = ${locationId}::uuid
        FOR UPDATE`;
      if (!voucher) throw notFound('Gift voucher');
      if (voucher.cancelledAt) {
        throw new AppException(
          HttpStatus.CONFLICT,
          'VOUCHER_CANCELLED',
          'The voucher was cancelled',
        );
      }
      if (
        voucher.validUntil &&
        dateString(voucher.validUntil) < localToday(Date.now(), location.timezone)
      ) {
        throw new AppException(HttpStatus.CONFLICT, 'VOUCHER_EXPIRED', 'The voucher has expired');
      }
      if (amountGrosze <= 0) {
        throw new AppException(
          HttpStatus.CONFLICT,
          'VISIT_COVERED',
          'Nothing is left to pay for the visit',
        );
      }
      if (voucher.balanceGrosze < amountGrosze) {
        throw new AppException(
          HttpStatus.CONFLICT,
          'VOUCHER_BALANCE',
          `Only ${voucher.balanceGrosze} is left on the voucher`,
        );
      }
      const updated = await tx.giftVoucher.update({
        where: { id: voucherId },
        data: { balanceGrosze: { decrement: amountGrosze } },
      });
      await tx.giftVoucherUse.create({
        data: {
          voucherId,
          amountGrosze,
          note: input.note ?? null,
          createdByUserId: userId,
          appointmentId: input.appointmentId ?? null,
        },
      });
      if (visit) await linkVoucherToVisitClient(tx, voucherId, visit.id);
      return updated;
    });
    return this.details(after, location);
  }

  /**
   * USA: the whole small rest in cash, by whoever handles the till (owners and managers). The
   * voucher is used up, and the cash leaves the till of today: no revenue and nobody's percent.
   * The voucher's row is held like for a payment, so the rest is either paid with or given, once.
   */
  async cashOut(
    m: MembershipContext,
    userId: string,
    locationId: string,
    voucherId: string,
    { amountGrosze }: CashOutGiftVoucherInput,
  ): Promise<GiftVoucherDetailsResponse> {
    const location = await this.access.writable(m, locationId);
    const after = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM gift_voucher WHERE id = ${voucherId}::uuid FOR UPDATE`;
      const voucher = await tx.giftVoucher.findFirst({ where: { id: voucherId, locationId } });
      if (!voucher) throw notFound('Gift voucher');
      if (voucher.cancelledAt)
        throw new AppException(
          HttpStatus.CONFLICT,
          'VOUCHER_CANCELLED',
          'The voucher was cancelled',
        );
      if (voucher.balanceGrosze !== amountGrosze)
        throw new AppException(
          HttpStatus.CONFLICT,
          'VOUCHER_BALANCE_CHANGED',
          'The voucher has another balance than the one shown',
        );
      if (amountGrosze >= cashOutBelowGrosze(location))
        throw new AppException(
          HttpStatus.CONFLICT,
          'VOUCHER_CASH_OUT_LIMIT',
          'This much cannot be given in cash',
        );
      const use = await tx.giftVoucherUse.create({
        data: { voucherId, amountGrosze, cashOut: true, createdByUserId: userId },
      });
      await this.cashMovement(tx, location, userId, 'out', voucher.code, use);
      return tx.giftVoucher.update({ where: { id: voucherId }, data: { balanceGrosze: 0 } });
    });
    return this.details(after, location);
  }

  /** The rest of a voucher leaves the till of today, or comes back to it when that was a mistake. */
  private async cashMovement(
    tx: Prisma.TransactionClient,
    location: Location,
    userId: string,
    kind: 'in' | 'out',
    code: string,
    use: { id: string; amountGrosze: number },
  ): Promise<void> {
    const user = await tx.user.findUniqueOrThrow({
      where: { id: userId },
      select: { name: true },
    });
    await tx.tillMovement.create({
      data: {
        locationId: location.id,
        date: new Date(localToday(Date.now(), location.timezone)),
        kind,
        amountGrosze: use.amountGrosze,
        note: `Gift card ${code}`,
        voucherUseId: use.id,
        voucherCode: code,
        createdByUserId: userId,
        createdByName: user.name ?? '',
      },
    });
  }

  /**
   * Task 530: "Cofnij płatność" — owners and managers undo a payment noted by mistake (wrong amount,
   * wrong voucher): what it took goes back to the voucher in one step, and the payment stays in the
   * list marked as undone (who and when). Undoing it again changes nothing. A cancelled voucher →
   * 409 VOUCHER_CANCELLED. An expired one gets the amount back too (the owner may give it more time).
   * A rest given in cash (USA) comes back to the till of today as well.
   */
  async undoUse(
    m: MembershipContext,
    userId: string,
    locationId: string,
    voucherId: string,
    useId: string,
  ): Promise<GiftVoucherDetailsResponse> {
    const location = await this.access.writable(m, locationId);
    const voucher = await this.prisma.giftVoucher.findFirst({
      where: { id: voucherId, locationId },
    });
    if (!voucher) throw notFound('Gift voucher');
    const use = await this.prisma.giftVoucherUse.findFirst({ where: { id: useId, voucherId } });
    if (!use) throw notFound('Gift voucher payment');
    if (use.counterSaleId && !use.undoneAt)
      throw new AppException(
        HttpStatus.CONFLICT,
        'COUNTER_SALE_PAID',
        'Cancel the sale to undo this payment',
      );
    if (use.checkout && !use.undoneAt)
      throw new AppException(
        HttpStatus.CONFLICT,
        'VISIT_ALREADY_PAID',
        'Refund the visit to undo this payment',
      );
    if (voucher.cancelledAt) {
      throw new AppException(HttpStatus.CONFLICT, 'VOUCHER_CANCELLED', 'The voucher was cancelled');
    }
    await this.prisma.$transaction(async (tx) => {
      // Checkout deducts earlier voucher payments from the bill. Serialize their reversal
      // with checkout on the same visit row, before touching the use or the voucher.
      const [visit] = use.appointmentId
        ? await tx.$queryRaw<{ settled: boolean }[]>`
            SELECT checkout_method IS NOT NULL AS settled FROM appointment
            WHERE id = ${use.appointmentId}::uuid AND location_id = ${locationId}::uuid
            FOR UPDATE`
        : [];
      if (use.appointmentId && !visit) throw notFound('Appointment');
      // Only the first of two undos at the same moment gives the amount back.
      const marked = await tx.giftVoucherUse.updateMany({
        where: { id: useId, voucherId, undoneAt: null },
        data: { undoneAt: new Date(), undoneByUserId: userId },
      });
      if (marked.count === 0) return;
      if (visit?.settled)
        throw new AppException(
          HttpStatus.CONFLICT,
          'VISIT_ALREADY_PAID',
          'Refund the visit to undo this payment',
        );
      const restored = await tx.giftVoucher.updateMany({
        where: { id: voucherId, locationId, cancelledAt: null },
        data: { balanceGrosze: { increment: use.amountGrosze } },
      });
      if (!restored.count) {
        // Roll back the undo marker too if cancellation won the race.
        throw new AppException(
          HttpStatus.CONFLICT,
          'VOUCHER_CANCELLED',
          'The voucher was cancelled',
        );
      }
      if (use.cashOut) await this.cashMovement(tx, location, userId, 'in', voucher.code, use);
    });
    const after = await this.prisma.giftVoucher.findUniqueOrThrow({ where: { id: voucherId } });
    return this.details(after, location);
  }

  /**
   * Task 498: "Zmień bon" — owners and managers move the last day (also to give an expired voucher
   * more time), fix who it is for and the note. The amount and what is left are not changed here.
   */
  async update(
    m: MembershipContext,
    locationId: string,
    voucherId: string,
    input: UpdateGiftVoucherInput,
  ): Promise<GiftVoucherResponse> {
    const location = await this.access.writable(m, locationId);
    if (neverExpires(location)) input = { ...input, validUntil: undefined };
    const voucher = await this.prisma.giftVoucher.findFirst({
      where: { id: voucherId, locationId },
    });
    if (!voucher) throw notFound('Gift voucher');
    if (voucher.cancelledAt) {
      throw new AppException(HttpStatus.CONFLICT, 'VOUCHER_CANCELLED', 'The voucher was cancelled');
    }
    if (input.validUntil && input.validUntil < localToday(Date.now(), location.timezone)) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'VOUCHER_DATE_PAST',
        'The voucher cannot end before today',
      );
    }
    const [updated] = await this.prisma.giftVoucher.updateManyAndReturn({
      where: { id: voucherId, locationId, cancelledAt: null },
      data: {
        ...(input.validUntil !== undefined && {
          validUntil: input.validUntil ? dateValue(input.validUntil) : null,
        }),
        ...(input.recipient !== undefined && { recipient: input.recipient }),
        ...(input.note !== undefined && { note: input.note }),
        ...(input.paymentMethod !== undefined && { paymentMethod: input.paymentMethod }),
      },
    });
    if (!updated)
      throw new AppException(HttpStatus.CONFLICT, 'VOUCHER_CANCELLED', 'The voucher was cancelled');
    return this.toVoucher(updated, location, await this.names([updated.createdByUserId]));
  }

  /** Owners and managers: sold by mistake or the money returned; the voucher cannot be used then. */
  async cancel(
    m: MembershipContext,
    locationId: string,
    voucherId: string,
    userId: string,
  ): Promise<GiftVoucherResponse> {
    const location = await this.access.writable(m, locationId);
    const updated = await this.prisma.$transaction(async (tx) => {
      // Redemption takes the same lock. Refund only what is left when we get it.
      await tx.$queryRaw`SELECT id FROM gift_voucher WHERE id = ${voucherId}::uuid AND location_id = ${locationId}::uuid FOR UPDATE`;
      const voucher = await tx.giftVoucher.findFirst({ where: { id: voucherId, locationId } });
      if (!voucher) throw notFound('Gift voucher');
      if (voucher.cancelledAt) return voucher;
      if (neverExpires(location)) await this.refuseCashedOut(tx, voucherId);
      const cancelledAt = new Date();
      const cancelled = await tx.giftVoucher.update({
        where: { id: voucherId },
        data: { cancelledAt, refundGrosze: voucher.balanceGrosze },
      });
      if (voucher.paymentMethod === 'cash' && voucher.balanceGrosze > 0) {
        const user = await tx.user.findUnique({ where: { id: userId }, select: { name: true } });
        await tx.tillMovement.create({
          data: {
            locationId,
            voucherRefundId: voucherId,
            kind: 'out',
            amountGrosze: voucher.balanceGrosze,
            date: dateValue(localToday(+cancelledAt, location.timezone)),
            createdAt: cancelledAt,
            createdByUserId: userId,
            createdByName: user?.name ?? '',
            note: 'Voucher refund',
          },
        });
      }
      return cancelled;
    });
    return this.toVoucher(updated, location, await this.names([updated.createdByUserId]));
  }

  /** The sale's cash leaves the till with a cancelled voucher: the rest must not leave it twice. */
  private async refuseCashedOut(tx: Prisma.TransactionClient, voucherId: string): Promise<void> {
    await tx.$queryRaw`SELECT id FROM gift_voucher WHERE id = ${voucherId}::uuid FOR UPDATE`;
    if (await tx.giftVoucherUse.count({ where: { voucherId, cashOut: true, undoneAt: null } }))
      throw new AppException(
        HttpStatus.CONFLICT,
        'VOUCHER_CASHED_OUT',
        'The rest of the voucher was given in cash: undo that first',
      );
  }
}
