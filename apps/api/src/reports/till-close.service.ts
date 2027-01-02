import { asPosted, corrections, originalBill } from './payment-corrections';
import { counterSales } from './counter-sales';
import { deliveredOrders } from './shop-orders';
import { finishShift, readDay, settlementConflict, type Finish } from './settlement';
import { settlesShifts, staffSettles } from './settlement-mode';
import { changeReminder, ownerDay, shiftReminder, type ReminderAction } from './shift-reminders';
import { visitTender } from './visit-tender';
import { HttpStatus, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { IDEMPOTENCY_KEY } from '../common/idempotency.interceptor';
import { AppException, forbidden, notFound } from '../common/app-exception';
import type { MembershipContext } from '../common/request-context';
import { isWriteConflict, serializable } from '../common/serializable';
import type {
  Location,
  PaymentMethod,
  Prisma,
  TillClose,
  TillCloseRevision,
  TillMovement,
} from '../generated/prisma/client';
import { LocationAccessService } from '../organizations/location-access.service';
import { voucherMoney } from '../vouchers/voucher-money';
import { PrismaService } from '../prisma/prisma.service';
import { addDays, instantToLocal, localToday, zonedToInstant } from '../scheduling/time';
import type { TillCloseResponse, TillHistoryResponse } from './reports.responses';
import type { CloseTillInput, TillMovementInput, VisitsCsvQuery } from './reports.schemas';
import { tillCsv, voucherRefundNote, type TillCsvLine } from './till-csv';
import { US_GIFT_CARD_WORDS } from '../vouchers/us-gift-card-words';

/** Task 239: how far back "Kasa nie została zamknięta" looks for a day with cash. */
const UNCLOSED_LOOKBACK_DAYS = 14;

/** Task 552: the ways of paying that are not cash, in the order "Zamknij kasę" lists them. */
const OTHER_METHODS = ['card', 'blik', 'transfer', 'other'] as const;

/** Visits whose money came in this period. A later refund keeps the payment on its day. */
const paidIn = (period: { gte: Date; lt: Date }) =>
  ({
    OR: [
      { status: 'completed', paidAt: period, paymentCorrections: { none: {} } },
      { paymentCorrections: { some: { paidAt: period } } },
    ],
  }) satisfies Prisma.AppointmentWhereInput;
const inPeriod = (period: { gte: Date; lt: Date }) => (visit: { paidAt: Date | null }) =>
  !!visit.paidAt && visit.paidAt >= period.gte && visit.paidAt < period.lt;

function localPeriod(location: Location, from: string, until = addDays(from, 1)) {
  return {
    gte: new Date(zonedToInstant(from, 0, location.timezone)),
    lt: new Date(zonedToInstant(until, 0, location.timezone)),
  };
}

/** Terminal and bank receipts follow the time of payment, independently of visit revenue. */
export async function otherPaymentsOfDay(
  prisma: PrismaService,
  location: Location,
  date: string,
): Promise<TillCloseResponse['otherPayments']> {
  const methods: PaymentMethod[] = [...OTHER_METHODS];
  const period = localPeriod(location, date);
  const [bills, vouchers, orders, counter, changes] = await Promise.all([
    prisma.appointment.findMany({
      where: {
        locationId: location.id,
        ...paidIn(period),
      },
      select: {
        paymentCorrections: originalBill,
        paidAt: true,
        paymentMethod: true,
        tipMethod: true,
        tipGrosze: true,
        checkoutMethod: true,
        splitCashGrosze: true,
        priceGrosze: true,
        discountGrosze: true,
        bonusServiceGrosze: true,
        bonusProductGrosze: true,
        serviceTaxGrosze: true,
        productTaxGrosze: true,
        voucherUses: { where: { undoneAt: null }, select: { amountGrosze: true, checkout: true } },
        productSales: { select: { quantity: true, unitPriceGrosze: true } },
      },
    }),
    voucherMoney(prisma, location.id, period),
    deliveredOrders(prisma, location.id, period),
    counterSales(prisma, location.id, period),
    corrections(prisma, location.id, period),
  ]);
  const visits = bills
    .map(asPosted)
    .filter(inPeriod(period))
    .filter((v) => v.checkoutMethod !== 'voucher');
  return OTHER_METHODS.map((method) => {
    const collected = orders.orders.reduce(
      (sum, o) => (o.pickupAt && o.paymentMethod === method ? sum + o.totalGrosze : sum),
      0,
    );
    const cod = method === 'other' ? orders.courierGrosze : 0;
    const sales = counter.byMethod.get(method) ?? 0;
    const shopTax = orders.orders.reduce(
      (sum, o) => (o.paymentMethod === method ? sum + o.productTaxGrosze : sum),
      counter.taxByMethod.get(method) ?? 0,
    );
    const own = visits.filter((a) => a.paymentMethod === method);
    const tenders = own.map(visitTender);
    let productsGrosze = tenders.reduce(
      (sum, t, i) =>
        sum + Math.max(0, Math.min(t.productTender, t.received - own[i]!.splitCashGrosze)),
      0,
    );
    // Split cash covers the sales tax last, like everywhere.
    let visitsTax = tenders.reduce(
      (sum, t, i) =>
        sum + Math.min(t.taxTender, t.received + t.taxTender - own[i]!.splitCashGrosze),
      0,
    );
    let visitsGrosze = own.reduce(
      (sum, v, i) =>
        sum +
        tenders[i]!.received +
        tenders[i]!.taxTender -
        v.splitCashGrosze +
        (v.tipMethod === method ? v.tipGrosze : 0),
      0,
    );
    const ofMethod = (parts: { method: string; amount: number }[]) =>
      parts.filter((p) => p.method === method).reduce((sum, p) => sum + p.amount, 0);
    for (const change of changes) {
      const product = ofMethod(change.productParts);
      const tax = ofMethod(change.taxParts);
      visitsTax += tax;
      productsGrosze += product;
      visitsGrosze += product + tax + ofMethod(change.serviceParts);
      if (change.bill.tipMethod === method) visitsGrosze += change.tip;
    }
    const sold = vouchers.get(method);
    const vouchersGrosze = sold?.grosze ?? 0;
    return {
      method,
      visits: own.length,
      visitsGrosze,
      productsGrosze: productsGrosze + collected + sales,
      vouchers: sold?.sold ?? 0,
      vouchersGrosze,
      ...(sales ? { counterSalesGrosze: sales } : {}),
      ...(cod ? { cashOnDeliveryGrosze: cod } : {}),
      ...(visitsTax + shopTax ? { salesTaxGrosze: visitsTax + shopTax } : {}),
      totalGrosze: visitsGrosze + vouchersGrosze + cod + collected + sales + shopTax,
    };
  }).filter((row) => row.visits > 0 || row.vouchers > 0 || row.totalGrosze !== 0);
}

function movementView(mv: TillMovement) {
  return {
    id: mv.id,
    ...(mv.voucherRefundId ? { voucherRefund: true as const } : {}),
    ...(mv.tipAppointmentId
      ? { tipAppointmentId: mv.tipAppointmentId, tipStaffName: mv.tipStaffName ?? '' }
      : {}),
    ...(mv.voucherCode ? { voucherCode: mv.voucherCode } : {}),
    kind: mv.kind,
    amountGrosze: mv.amountGrosze,
    note: mv.note,
    createdByName: mv.createdByName,
    createdAt: mv.createdAt.toISOString(),
  };
}

function countView(row: TillClose | TillCloseRevision) {
  return {
    ...(row.fiscalTotalGrosze !== null
      ? {
          fiscal: {
            totalGrosze: row.fiscalTotalGrosze,
            servicesGrosze: row.fiscalServicesGrosze ?? undefined,
            productsGrosze: row.fiscalProductsGrosze ?? undefined,
          },
        }
      : {}),
    countedCashGrosze: row.countedCashGrosze,
    expectedCashGrosze: row.expectedCashGrosze,
    differenceGrosze: row.countedCashGrosze - row.expectedCashGrosze,
    note: row.note,
    nonCashChecked: row.nonCashChecked,
    closedByName: row.closedByName,
    closedAt: row.closedAt.toISOString(),
  };
}

const dayNotStarted = (): AppException =>
  new AppException(
    HttpStatus.CONFLICT,
    'DAY_NOT_STARTED',
    'The till of a day that has not started cannot be closed',
  );

/**
 * Task 232: "Zamknij kasę" — at the end of a day the owner or a manager types how much cash is
 * in the till; the app puts it beside what the visits of that day paid in cash (task 227)
 * should have brought and shows the difference. Recounting archives the previous count. Only for
 * those who see the whole salon (owners and the location's managers); a specialist gets 403.
 * Tips are not receipts. Cash payouts and returns already appear in the movements.
 *
 * Task 236: cash put into the till (change for the day) or taken out of it (bought towels,
 * taken to the bank) is noted with a reason; the till should then hold the cash visits plus
 * what was put in minus what was taken out.
 */
@Injectable()
export class TillCloseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
  ) {}

  // Re-read the entire snapshot on concurrent confirmations, never just retry the write.
  private async settle<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return serializable(this.prisma, work).catch((error: unknown) => {
      throw isWriteConflict(error) ? settlementConflict() : error;
    });
  }

  async day(m: MembershipContext, userId: string, locationId: string, date: string) {
    const location = await this.access.readable(m, locationId);
    if (m.role === 'staff' && !staffSettles(location) && !m.permissions.viewOwnEarnings)
      throw forbidden();
    const now = Date.now();
    const yesterday = addDays(localToday(now, location.timezone), -1);
    if (settlesShifts(location) && m.role === 'owner' && date === yesterday)
      return ownerDay(this.prisma, location, date, now);
    if (date !== yesterday && (await shiftReminder(this.prisma, location, m, userId)))
      throw forbidden();
    return readDay(this.prisma, location, date, m.role === 'staff' ? userId : undefined);
  }

  async reminder(m: MembershipContext, userId: string, locationId: string, input: ReminderAction) {
    await this.access.readable(m, locationId);
    return this.settle(async (tx) => {
      const location = await tx.location.findUniqueOrThrow({ where: { id: locationId } });
      await changeReminder(tx, location, m, userId, input);
    });
  }

  async finish(m: MembershipContext, userId: string, locationId: string, input: Finish) {
    await this.access.readable(m, locationId);
    return this.settle(async (tx) => {
      const current = await tx.location.findUniqueOrThrow({ where: { id: locationId } });
      const block = await shiftReminder(tx, current, m, userId);
      if (block && input.date !== block.date) throw forbidden();
      return finishShift(tx, current, m, userId, input);
    });
  }

  async get(m: MembershipContext, locationId: string, date: string): Promise<TillCloseResponse> {
    const location = await this.access.writable(m, locationId, 'viewReports');
    if (settlesShifts(location) && m.role === 'staff') throw forbidden();
    return this.view(location, date);
  }

  async history(
    m: MembershipContext,
    locationId: string,
    date: string,
  ): Promise<TillHistoryResponse> {
    const location = await this.access.writable(m, locationId);
    const day = { locationId, date: new Date(date) };
    // Read the current count and its predecessors from the same snapshot during a recount.
    const [current, removed] = await this.prisma.$transaction(
      [
        this.prisma.tillClose.findUnique({
          where: { locationId_date: day },
          include: { revisions: { orderBy: { closedAt: 'asc' } } },
        }),
        this.prisma.tillMovement.findMany({
          where: { ...day, removedAt: { not: null } },
          orderBy: [{ removedAt: 'asc' }, { id: 'asc' }],
        }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    const counts = current ? [...current.revisions, current].map(countView) : [];
    return {
      date,
      currency: location.currency,
      closes: counts.map((after, i) => ({ before: counts[i - 1] ?? null, after })),
      removedMovements: removed.map((row) => ({
        before: movementView(row),
        after: null,
        removedByName: row.removedByName!,
        removedAt: row.removedAt!.toISOString(),
      })),
    };
  }

  async close(
    m: MembershipContext,
    userId: string,
    locationId: string,
    input: CloseTillInput,
  ): Promise<TillCloseResponse> {
    const location = await this.access.writable(m, locationId);
    if (input.date > localToday(Date.now(), location.timezone)) {
      throw dayNotStarted();
    }
    const closedByName = await this.userName(userId);
    await this.settle(async (tx) => {
      const current = await tx.location.findUniqueOrThrow({ where: { id: locationId } });
      const date = new Date(input.date);
      const where = { locationId_date: { locationId, date } };
      const previous = await tx.tillClose.findUnique({ where });
      if (
        input.expectedClosedAt !== undefined &&
        input.expectedClosedAt !== (previous?.closedAt.toISOString() ?? null)
      ) {
        throw new AppException(HttpStatus.CONFLICT, 'VERSION_CONFLICT', 'Reload the till close');
      }
      if (current.countCash) {
        const day = await readDay(tx, current, input.date);
        if (!input.fiscal || day.staff.some((s) => !s.settled)) throw settlementConflict();
      } else if (input.fiscal) throw settlementConflict();
      const { expected } = await this.cash(current, input.date, tx);
      const data = {
        countedCashGrosze: input.countedCashGrosze,
        expectedCashGrosze: expected,
        note: input.note?.trim() || null,
        nonCashChecked: input.nonCashChecked ?? false,
        closedByUserId: userId,
        closedByName,
        // Even a legacy recount in the same millisecond must invalidate the previous version.
        closedAt: new Date(Math.max(Date.now(), (previous?.closedAt.getTime() ?? 0) + 1)),
        ...(input.fiscal
          ? {
              fiscalTotalGrosze: input.fiscal.totalGrosze,
              fiscalServicesGrosze: input.fiscal.servicesGrosze ?? null,
              fiscalProductsGrosze: input.fiscal.productsGrosze ?? null,
            }
          : {}),
      };
      if (previous) {
        await tx.tillCloseRevision.create({
          data: {
            closeId: previous.id,
            closedAt: previous.closedAt,
            closedByUserId: previous.closedByUserId,
            closedByName: previous.closedByName,
            countedCashGrosze: previous.countedCashGrosze,
            expectedCashGrosze: previous.expectedCashGrosze,
            note: previous.note,
            nonCashChecked: previous.nonCashChecked,
            fiscalTotalGrosze: previous.fiscalTotalGrosze,
            fiscalServicesGrosze: previous.fiscalServicesGrosze,
            fiscalProductsGrosze: previous.fiscalProductsGrosze,
          },
        });
      }
      await tx.tillClose.upsert({
        where,
        create: { locationId, date, ...data },
        update: data,
      });
    });
    return this.view(location, input.date);
  }

  /** Task 236: notes cash put into ("in") or taken out of ("out") the till on a day. */
  async addMovement(
    m: MembershipContext,
    userId: string,
    locationId: string,
    input: TillMovementInput,
    key: string | undefined,
  ): Promise<TillCloseResponse> {
    const location = await this.access.writable(m, locationId);
    if (input.date > localToday(Date.now(), location.timezone)) {
      throw dayNotStarted();
    }
    if (!key || !IDEMPOTENCY_KEY.test(key)) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'Idempotency-Key must be 8–100 letters, digits, - or _',
      );
    }
    const data = {
      ...input,
      locationId,
      date: new Date(input.date),
      createdByUserId: userId,
      createdByName: await this.userName(userId),
    };
    // Commit the key and movement together. A replay reads the current state of the drawer,
    // even if the original movement has since been removed.
    const scope = `till-movement:${location.id}:${userId}`;
    const requestHash = createHash('sha256').update(JSON.stringify(input)).digest('hex');
    await this.settle(async (tx) => {
      const previous = await tx.idempotencyKey.findUnique({
        where: { scope_key: { scope, key } },
      });
      if (previous && previous.expiresAt.getTime() > Date.now()) {
        if (previous.requestHash !== requestHash)
          throw new AppException(
            HttpStatus.UNPROCESSABLE_ENTITY,
            'IDEMPOTENCY_KEY_REUSED',
            'This Idempotency-Key was used for a different request',
          );
        return;
      }
      if (previous) await tx.idempotencyKey.deleteMany({ where: { id: previous.id } });
      await tx.idempotencyKey.create({
        data: {
          scope,
          key,
          requestHash,
          completed: true,
          expiresAt: new Date(Date.now() + 24 * 60 * 60_000),
        },
      });
      await tx.tillMovement.create({ data });
    });
    return this.view(location, input.date);
  }

  /** Task 236: removes a cash movement noted by mistake; answers the till of its day. */
  async removeMovement(
    m: MembershipContext,
    userId: string,
    locationId: string,
    movementId: string,
  ): Promise<TillCloseResponse> {
    const location = await this.access.writable(m, locationId);
    const removedByName = await this.userName(userId);
    const [row] = await this.prisma.tillMovement.updateManyAndReturn({
      // What belongs to a visit or to a gift voucher is undone there, with its other half.
      where: {
        id: movementId,
        locationId,
        tipAppointmentId: null,
        voucherUseId: null,
        voucherRefundId: null,
        removedAt: null,
      },
      data: { removedAt: new Date(), removedByUserId: userId, removedByName },
      select: { date: true },
    });
    if (!row) throw notFound('Till movement');
    return this.view(location, row.date.toISOString().slice(0, 10));
  }

  /**
   * Task 238: the till of a period as a CSV cash journal for the accountant — every cash put in
   * or taken out and every close, oldest first. Owners and managers only, like the till itself.
   */
  async csv(
    m: MembershipContext,
    locationId: string,
    query: VisitsCsvQuery,
  ): Promise<{ csv: string; fileName: string }> {
    const location = await this.access.writable(m, locationId, 'viewReports');
    if (settlesShifts(location) && m.role === 'staff') throw forbidden();
    const days = {
      gte: new Date(`${query.from}T00:00:00Z`),
      lte: new Date(`${query.to}T00:00:00Z`),
    };
    const [movements, closes] = await Promise.all([
      this.prisma.tillMovement.findMany({ where: { locationId, date: days, removedAt: null } }),
      this.prisma.tillClose.findMany({ where: { locationId, date: days } }),
    ]);
    const tz = location.timezone;
    // Task 553: each counted day with what it brought not in cash.
    const nonCash = new Map<string, number>(
      await Promise.all(
        closes.map(async (c) => {
          const day = c.date.toISOString().slice(0, 10);
          const rows = await otherPaymentsOfDay(this.prisma, location, day);
          return [day, rows.reduce((sum, r) => sum + r.totalGrosze, 0)] as const;
        }),
      ),
    );
    const lines: (TillCsvLine & { at: number })[] = [
      ...movements.map((mv) => ({
        date: mv.date.toISOString().slice(0, 10),
        time: instantToLocal(mv.createdAt.getTime(), tz).time,
        at: mv.createdAt.getTime(),
        kind: mv.kind,
        amountGrosze: mv.amountGrosze,
        expectedGrosze: null,
        note: mv.voucherRefundId
          ? voucherRefundNote[query.locale]
          : mv.voucherCode
            ? `${US_GIFT_CARD_WORDS[query.locale].cashOut}: ${mv.voucherCode}`
            : mv.note,
        by: mv.createdByName,
        nonCashGrosze: null,
      })),
      ...closes.map((c) => ({
        date: c.date.toISOString().slice(0, 10),
        time: instantToLocal(c.closedAt.getTime(), tz).time,
        at: c.closedAt.getTime(),
        kind: 'close' as const,
        amountGrosze: c.countedCashGrosze,
        expectedGrosze: c.expectedCashGrosze,
        note: c.note,
        by: c.closedByName,
        nonCashGrosze: nonCash.get(c.date.toISOString().slice(0, 10)) ?? 0,
      })),
    ];
    // By till day; within a day in the order noted, the close of the day last.
    lines.sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        Number(a.kind === 'close') - Number(b.kind === 'close') ||
        a.at - b.at,
    );
    return {
      csv: tillCsv(lines, query.locale),
      fileName: `till-${location.slug}-${query.from}-${query.to}.csv`,
    };
  }

  private async userName(userId: string): Promise<string> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { name: true },
    });
    return user?.name ?? '';
  }

  private async view(location: Location, date: string): Promise<TillCloseResponse> {
    const [cash, row, unclosedDay] = await Promise.all([
      this.cash(location, date),
      this.prisma.tillClose.findUnique({
        where: {
          locationId_date: { locationId: location.id, date: new Date(`${date}T00:00:00Z`) },
        },
      }),
      this.unclosedDay(location, date),
    ]);
    return {
      date,
      currency: location.currency,
      controlled: location.countCash,
      expectedCashGrosze: cash.expected,
      visitsCashGrosze: cash.visits,
      ...(cash.tax ? { salesTaxCashGrosze: cash.tax } : {}),
      ...(cash.counter ? { counterSalesCashGrosze: cash.counter } : {}),
      visitsVoucherGrosze: cash.visitsVouchers,
      visitsProductsGrosze: cash.products,
      vouchersCashGrosze: cash.vouchers,
      bonusesGrosze: cash.bonuses,
      otherPayments: await otherPaymentsOfDay(this.prisma, location, date),
      cashInGrosze: cash.cashIn,
      cashOutGrosze: cash.cashOut,
      movements: cash.movements.map(movementView),
      close: row ? countView(row) : null,
      unclosedDay,
    };
  }

  /**
   * Task 239: "Kasa nie została zamknięta" — the latest day before `date` (up to 14 days back)
   * on which the till had a cash receipt or a movement. That day when its till was not counted; null when it was, or there was none.
   */
  private async unclosedDay(location: Location, date: string): Promise<string | null> {
    const from = addDays(date, -UNCLOSED_LOOKBACK_DAYS);
    const period = localPeriod(location, from, date);
    const [visit, movement, voucher, counter, pickup] = await Promise.all([
      this.prisma.appointment.findFirst({
        where: {
          locationId: location.id,
          status: 'completed',
          OR: [{ paymentMethod: 'cash' }, { splitCashGrosze: { gt: 0 } }],
          paidAt: period,
        },
        orderBy: { paidAt: 'desc' },
        select: { paidAt: true },
      }),
      this.prisma.tillMovement.findFirst({
        where: {
          removedAt: null,
          locationId: location.id,
          date: { gte: new Date(`${from}T00:00:00Z`), lt: new Date(`${date}T00:00:00Z`) },
        },
        orderBy: { date: 'desc' },
        select: { date: true },
      }),
      this.prisma.giftVoucher.findFirst({
        where: {
          locationId: location.id,
          paymentMethod: 'cash',
          createdAt: period,
        },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      }),
      this.prisma.counterSale.findFirst({
        where: {
          locationId: location.id,
          paymentMethod: 'cash',
          cancelledAt: null,
          createdAt: period,
        },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      }),
      this.prisma.shopOrder.findFirst({
        where: {
          locationId: location.id,
          status: 'delivered',
          pickupAt: { not: null },
          pickupPaymentMethod: 'cash',
          deliveredAt: period,
        },
        orderBy: { deliveredAt: 'desc' },
        select: { deliveredAt: true },
      }),
    ]);
    const days = [
      pickup?.deliveredAt
        ? instantToLocal(pickup.deliveredAt.getTime(), location.timezone).date
        : '',
      visit?.paidAt ? instantToLocal(visit.paidAt.getTime(), location.timezone).date : '',
      movement ? movement.date.toISOString().slice(0, 10) : '',
      voucher ? instantToLocal(voucher.createdAt.getTime(), location.timezone).date : '',
      counter ? instantToLocal(counter.createdAt.getTime(), location.timezone).date : '',
    ];
    const latest = days.sort().at(-1);
    if (!latest) return null;
    const closed = await this.prisma.tillClose.findUnique({
      where: {
        locationId_date: { locationId: location.id, date: new Date(`${latest}T00:00:00Z`) },
      },
      select: { id: true },
    });
    return closed ? null : latest;
  }

  /**
   * Cash received on this local day for visits, products, pickups and vouchers, plus movements.
   */
  private async cash(location: Location, date: string, db: Prisma.TransactionClient = this.prisma) {
    const period = localPeriod(location, date);
    const [
      { cash: visits, vouchers: visitsVouchers, products, tax, bonuses },
      { byMethod, taxByMethod },
      pickups,
      vouchers,
      movements,
    ] = await Promise.all([
      this.visitsCash(location, date, db),
      counterSales(db, location.id, period),
      db.shopOrder.aggregate({
        where: {
          locationId: location.id,
          status: 'delivered',
          pickupAt: { not: null },
          pickupPaymentMethod: 'cash',
          deliveredAt: period,
        },
        _sum: { totalGrosze: true, productTaxGrosze: true },
      }),
      this.vouchersCash(location, date, db),
      db.tillMovement.findMany({
        where: { removedAt: null, locationId: location.id, date: new Date(`${date}T00:00:00Z`) },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
    ]);
    const sum = (kind: 'in' | 'out') =>
      movements.filter((mv) => mv.kind === kind).reduce((s, mv) => s + mv.amountGrosze, 0);
    const cashIn = sum('in');
    const cashOut = sum('out');
    const counter = byMethod.get('cash') ?? 0;
    const counterTax = taxByMethod.get('cash') ?? 0;
    const pickup = pickups._sum.totalGrosze ?? 0;
    const pickupTax = pickups._sum.productTaxGrosze ?? 0;
    return {
      // The apps add up the lines of the till, so both kinds of product sales go in the two sums they know.
      visits: visits + counter + counterTax + pickup + pickupTax,
      visitsVouchers,
      bonuses,
      products: products + counter + pickup,
      counter,
      tax: tax + counterTax + pickupTax,
      vouchers,
      cashIn,
      cashOut,
      expected: visits + counter + counterTax + pickup + pickupTax + vouchers + cashIn - cashOut,
      movements,
    };
  }

  /**
   * Cash collected for completed visits on the payment day (price minus
   * discounts, plus — task 615 — the products sold at them, paid with the visit), and — task 546 — the part of them paid with gift vouchers ("Zapłać bonem" in the
   * visit card, not undone), which is not cash in the till: the salon took that money when it
   * sold the voucher.
   */
  private async visitsCash(
    location: Location,
    date: string,
    db: Prisma.TransactionClient,
  ): Promise<{
    cash: number;
    vouchers: number;
    products: number;
    tax: number;
    bonuses: number;
  }> {
    const period = localPeriod(location, date);
    const rows = await db.appointment.findMany({
      where: {
        locationId: location.id,
        ...paidIn(period),
      },
      select: {
        paymentCorrections: originalBill,
        paidAt: true,
        paymentMethod: true,
        splitCashGrosze: true,
        priceGrosze: true,
        discountGrosze: true,
        bonusServiceGrosze: true,
        bonusProductGrosze: true,
        serviceTaxGrosze: true,
        productTaxGrosze: true,
        voucherUses: { where: { undoneAt: null }, select: { amountGrosze: true, checkout: true } },
        productSales: { select: { quantity: true, unitPriceGrosze: true } },
      },
    });
    let bonuses = 0;
    let cash = 0;
    let vouchers = 0;
    let products = 0;
    let tax = 0;
    for (const a of rows.map(asPosted).filter(inPeriod(period))) {
      bonuses += a.bonusServiceGrosze + a.bonusProductGrosze;
      if (a.paymentMethod !== 'cash' && !a.splitCashGrosze) continue;
      const tender = visitTender(a);
      const paid = a.splitCashGrosze || tender.received + tender.taxTender;
      cash += paid;
      vouchers += tender.voucher + tender.taxVoucher;
      products += Math.max(
        0,
        Math.min(tender.productTender, paid - (tender.received - tender.productTender)),
      );
      tax += Math.max(0, paid - tender.received);
    }
    const inCash = (parts: { method: string; amount: number }[]) =>
      parts.filter((p) => p.method === 'cash').reduce((sum, p) => sum + p.amount, 0);
    for (const change of await corrections(db, location.id, period)) {
      bonuses += change.bonus;
      if (change.bill.paymentMethod === 'cash' || change.bill.splitCashGrosze)
        vouchers += change.voucher + change.taxVoucher;
      const product = inCash(change.productParts);
      const taxCash = inCash(change.taxParts);
      tax += taxCash;
      products += product;
      cash += product + taxCash + inCash(change.serviceParts);
    }
    return { cash, vouchers, products, tax, bonuses };
  }

  /**
   * A cancellation is a separate payout, one of the movements. The sale stays on its local day.
   * Older cancellations wrote no payout: they are taken off here.
   */
  private async vouchersCash(
    location: Location,
    date: string,
    db: Prisma.TransactionClient,
  ): Promise<number> {
    const row = (await voucherMoney(db, location.id, localPeriod(location, date))).get('cash');
    return row ? row.grosze + row.paidOut : 0;
  }
}
