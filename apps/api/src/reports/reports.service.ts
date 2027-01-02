import { asPosted, corrections, originalBill, paidOrCorrected } from './payment-corrections';
import { Injectable } from '@nestjs/common';
import { forbidden } from '../common/app-exception';
import { AuditService } from '../common/audit.service';
import type { MembershipContext } from '../common/request-context';
import { cameOnce, dueToComeBack, missedVisits } from '../booking/customers.service';
import { creditedStaff, ownSales } from '../booking/sale-staff';
import { worksWithAllVisits } from '../organizations/permissions';
import { LocationAccessService } from '../organizations/location-access.service';
import { PrismaService } from '../prisma/prisma.service';
import { voucherMoney } from '../vouchers/voucher-money';
import {
  addDays,
  datesBetween,
  daysBetween,
  instantToLocal,
  isoWeekday,
  localToday,
  zonedToInstant,
} from '../scheduling/time';
import type { Location, PaymentMethod, Prisma } from '../generated/prisma/client';
import type { InstantRange, LocalInterval } from '../scheduling/slots';
import { commissionGrosze, permilleToPercent } from './commissions.service';
import { productRateHistory, type ProductPaid } from './product-rates';
import { periodRates, sumBase, type Paid } from './rate-steps';
import { dayNet, isCorrection, splitTax, type DayLine, type DayPay } from './day-net';
import { dayReport, type OpenVisit } from './day-report';
import { readShifts } from './settlement';
import { settlesShifts, staffSettles } from './settlement-mode';
import { counterSales } from './counter-sales';
import { addsSalesTax, salesTaxCollected, salesTaxHistory, sumTax, visitTax } from './sales-tax';
import { deliveredOrders } from './shop-orders';
import { payBase, vatHistory, type VatHistory } from './vat';
import { occupancy, occupancyPercent } from './occupancy';
import { ownerEarnings, payouts, servicesRanking, timeSeries } from './earnings';
import { splitVoucherService, spreadParts, visitParts, visitTender } from './visit-tender';
import type {
  DayNet,
  DayReport,
  DaySummary,
  DayMoneyResponse,
  SalonReport,
} from './reports.responses';
import type { ReportQuery } from './reports.schemas';
import { payoutCsv } from './payout-csv';
import { productsCsv } from './products-csv';
import { stockHistoryCsv } from './stock-history-csv';
import { otherPaymentsOfDay } from './till-close.service';
import { visitsCsv, type CsvLocale } from './visits-csv';
import { seesPrivateReviews } from '../reviews/took-place';

// A salon-wide report alone does not grant access to procurement.
const seesPurchases = (m: MembershipContext) =>
  m.role !== 'staff' || (m.permissions.viewReports && m.permissions.manageShop);

const stockAt = (locationId: string): Prisma.StockMovementWhereInput => ({
  OR: [{ product: { locationId } }, { archivedProduct: { locationId } }],
});

// Exactly one link is set, enforced by stock_movement_one_product.
function stockProduct<T>(row: { product: T | null; archivedProduct: T | null }): T {
  return row.product ?? row.archivedProduct!;
}

const staffName = { select: { id: true, displayName: true } };

// The bill determines the date, the credited specialist determines visibility.
function salesInPeriod(
  locationId: string,
  staffIds: string[] | null,
  from: Date,
  to: Date,
): Prisma.ProductSaleWhereInput {
  const period = { gte: from, lt: to };
  return {
    locationId,
    OR: [
      { appointment: { startAt: period, ...paidOrCorrected } },
      { appointmentId: null, createdAt: period },
    ],
    ...(staffIds ? { AND: ownSales(staffIds) } : {}),
  };
}

/** Task 227: a payment method, or "unknown" when the staff did not say. */
type PaymentKey = PaymentMethod | 'unknown';

interface Counts {
  completed: number;
  noShow: number;
  revenueGrosze: number;
  paid: number;
  cancelledByClient: number;
  cancelledBySalon: number;
}

const emptyCounts = (): Counts => ({
  completed: 0,
  noShow: 0,
  revenueGrosze: 0,
  paid: 0,
  cancelledByClient: 0,
  cancelledBySalon: 0,
});

const LEAD_BUCKETS = ['sameDay', 'nextDay', 'week', 'twoWeeks', 'later'] as const;

/**
 * Task 260: how far ahead the visits of the period were booked — days between the booking and the
 * visit in the salon's own dates. Cancelled visits and entries made after the visit began (the
 * salon writing down a walk-in or a past visit) do not count.
 */
export function leadTime(
  rows: { status: string; source: string; startAt: Date; createdAt: Date }[],
  tz: string,
): SalonReport['leadTime'] {
  const buckets = new Map<
    (typeof LEAD_BUCKETS)[number],
    { key: (typeof LEAD_BUCKETS)[number]; visits: number; online: number }
  >(LEAD_BUCKETS.map((key) => [key, { key, visits: 0, online: 0 }]));
  const days: number[] = [];
  for (const a of rows) {
    if (a.status === 'cancelled' || a.createdAt >= a.startAt) continue;
    const ahead = Math.round(
      (Date.parse(instantToLocal(a.startAt.getTime(), tz).date) -
        Date.parse(instantToLocal(a.createdAt.getTime(), tz).date)) /
        86_400_000,
    );
    days.push(ahead);
    const key =
      ahead <= 0
        ? 'sameDay'
        : ahead === 1
          ? 'nextDay'
          : ahead <= 7
            ? 'week'
            : ahead <= 14
              ? 'twoWeeks'
              : 'later';
    const bucket = buckets.get(key)!;
    bucket.visits++;
    if (a.source === 'online') bucket.online++;
  }
  days.sort((x, y) => x - y);
  const mid = Math.floor(days.length / 2);
  return {
    visits: days.length,
    medianDays:
      days.length === 0
        ? null
        : Math.round(days.length % 2 === 1 ? days[mid]! : (days[mid - 1]! + days[mid]!) / 2),
    buckets: [...buckets.values()],
  };
}

const NOTICE_BUCKETS = ['twoHours', 'day', 'threeDays', 'later'] as const;

/**
 * Task 294: "Kiedy klienci odwołują" — how long before the visit the clients cancelled the visits
 * of the period: under 2 hours (or after the start), 2–24 hours, 1–3 days, earlier. Only
 * cancellations by the client; the salon's own ones and visits without a cancellation time do not
 * count.
 */
export function cancelNotice(
  rows: { status: string; cancelledBy: string | null; cancelledAt: Date | null; startAt: Date }[],
): SalonReport['cancelNotice'] {
  const buckets = new Map<
    (typeof NOTICE_BUCKETS)[number],
    { key: (typeof NOTICE_BUCKETS)[number]; cancelled: number }
  >(NOTICE_BUCKETS.map((key) => [key, { key, cancelled: 0 }]));
  let cancelled = 0;
  for (const a of rows) {
    if (a.status !== 'cancelled' || a.cancelledBy !== 'customer' || !a.cancelledAt) continue;
    const hours = (a.startAt.getTime() - a.cancelledAt.getTime()) / 3_600_000;
    const key = hours < 2 ? 'twoHours' : hours < 24 ? 'day' : hours < 72 ? 'threeDays' : 'later';
    buckets.get(key)!.cancelled++;
    cancelled++;
  }
  return { cancelled, buckets: [...buckets.values()] };
}

const DISCOUNT_KINDS = ['coupon', 'tier', 'happyHours'] as const;

/**
 * Task 304: "Rabaty" — what the salon gave away on the paid visits of the period, by kind: the
 * client's loyalty coupons, the client's tier discount and the salon's happy hours. Coupons and
 * the tier are part of discountGrosze (tierDiscountGrosze is the tier's part); happy hours are
 * already in the visit price (listPriceGrosze is the price before them).
 */
export function discounts(
  rows: {
    status: string;
    paidAt: Date | null;
    priceGrosze: number;
    discountGrosze: number;
    tierDiscountGrosze: number;
    listPriceGrosze: number | null;
  }[],
): SalonReport['discounts'] {
  const kinds = new Map<
    (typeof DISCOUNT_KINDS)[number],
    { key: (typeof DISCOUNT_KINDS)[number]; visits: number; grosze: number }
  >(DISCOUNT_KINDS.map((key) => [key, { key, visits: 0, grosze: 0 }]));
  let totalGrosze = 0;
  let visits = 0;
  for (const a of rows) {
    if (a.status !== 'completed' || !a.paidAt) continue;
    const parts = {
      coupon: Math.max(0, a.discountGrosze - a.tierDiscountGrosze),
      tier: Math.max(0, a.tierDiscountGrosze),
      happyHours: a.listPriceGrosze === null ? 0 : Math.max(0, a.listPriceGrosze - a.priceGrosze),
    };
    let any = false;
    for (const key of DISCOUNT_KINDS) {
      if (parts[key] <= 0) continue;
      const kind = kinds.get(key)!;
      kind.visits++;
      kind.grosze += parts[key];
      totalGrosze += parts[key];
      any = true;
    }
    if (any) visits++;
  }
  return { totalGrosze, visits, kinds: [...kinds.values()] };
}

const byRevenue = <T extends Counts & { name: string | null }>(a: T, b: T): number =>
  b.revenueGrosze - a.revenueGrosze ||
  b.completed - a.completed ||
  (a.name ?? '').localeCompare(b.name ?? '');

/**
 * Task 14: the salon owner's report for a period (the salon's own dates).
 *
 * Owners and managers of the location see the whole salon. A specialist sees only
 * their own visits, and only with "viewOwnEarnings" (prices and own results);
 * without it the report is refused. Held and expired slots never count. Revenue is
 * what paid visits brought: the visit price minus loyalty discounts.
 */
@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
    private readonly audit: AuditService,
  ) {}

  async get(
    m: MembershipContext,
    userId: string,
    locationId: string,
    query: ReportQuery,
  ): Promise<SalonReport> {
    const { location, staffIds, own, rangeStart, rangeEnd } = await this.scope(
      m,
      userId,
      locationId,
      query,
    );
    const tz = location.timezone;
    const rules = await vatHistory(this.prisma, locationId);
    const bills = await this.prisma.appointment.findMany({
      where: {
        locationId,
        status: { notIn: ['held', 'expired'] },
        startAt: { gte: rangeStart, lt: rangeEnd },
        ...(staffIds ? { staffId: { in: staffIds } } : {}),
      },
      select: {
        paymentCorrections: originalBill,
        status: true,
        source: true,
        startAt: true,
        createdAt: true,
        priceGrosze: true,
        discountGrosze: true,
        tierDiscountGrosze: true,
        listPriceGrosze: true,
        paidAt: true,
        splitCashGrosze: true,
        checkoutMethod: true,
        bonusServiceGrosze: true,
        bonusProductGrosze: true,
        paymentMethod: true,
        voucherUses: {
          where: { undoneAt: null },
          select: { amountGrosze: true, checkout: true },
        },
        tipPaidOut: true,
        tipMethod: true,
        tipGrosze: true,
        cancelledBy: true,
        cancelledAt: true,
        customerId: true,
        channel: true,
        channelStaffId: true,
        staff: { select: { id: true, displayName: true } },
        service: {
          select: { id: true, name: true, category: { select: { id: true, name: true } } },
        },
      },
      orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
    });
    const rows = bills.map(asPosted);

    const totals = {
      visits: rows.length,
      upcoming: 0,
      ...emptyCounts(),
      online: 0,
      discountGrosze: 0,
      averageTicketGrosze: 0,
      clients: 0,
      newClients: 0,
    };
    const serviceMonths = new Map<string, Map<string, Paid[]>>();
    const staff = new Map<string, Counts & { id: string; displayName: string; name: string }>();
    const services = new Map<string, Counts & { id: string; name: string }>();
    // Task 256: the same by price-list category; '' = services without a category.
    const categories = new Map<string, Counts & { id: string | null; name: string | null }>();
    const days = new Map(
      datesBetween(query.from, query.to).map((date) => [
        date,
        { date, completed: 0, revenueGrosze: 0 },
      ]),
    );
    const clients = new Set<string>();
    const bonusPayment = {
      method: 'bonusy' as const,
      paid: 0,
      serviceGrosze: 0,
      productsGrosze: 0,
    };
    const payments = new Map<
      PaymentKey,
      { method: PaymentKey; paid: number; revenueGrosze: number }
    >();
    const busy = new Map<string, { weekday: number; hour: number; visits: number }>();
    // Task 229: tips of the visits that took place — by specialist; not part of the revenue.
    const tips = { totalGrosze: 0, visits: 0 };
    const unpaidTips = new Map<string, number>();
    const tipsByStaff = new Map<
      string,
      { id: string; displayName: string; tipsGrosze: number; visits: number }
    >();
    const byClient = new Map<string, { completed: number; revenueGrosze: number }>();
    const lastVisit = new Map<
      string,
      { startAt: Date; staff: { id: string; displayName: string } }
    >();
    const weekdays = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
      weekday,
      completed: 0,
      noShow: 0,
      revenueGrosze: 0,
    }));

    for (const a of rows) {
      const staffRow =
        staff.get(a.staff.id) ??
        staff
          .set(a.staff.id, { ...a.staff, name: a.staff.displayName, ...emptyCounts() })
          .get(a.staff.id)!;
      const serviceRow =
        services.get(a.service.id) ??
        services
          .set(a.service.id, { id: a.service.id, name: a.service.name, ...emptyCounts() })
          .get(a.service.id)!;
      const category = a.service.category;
      const categoryKey = category?.id ?? '';
      const categoryRow =
        categories.get(categoryKey) ??
        categories
          .set(categoryKey, {
            id: category?.id ?? null,
            name: category?.name ?? null,
            ...emptyCounts(),
          })
          .get(categoryKey)!;
      const localDate = instantToLocal(a.startAt.getTime(), tz).date;
      const day = days.get(localDate);
      const weekday = weekdays[isoWeekday(localDate) - 1]!;
      const targets: Counts[] = [totals, staffRow, serviceRow, categoryRow];

      if (a.status === 'cancelled') {
        for (const t of targets) {
          if (a.cancelledBy === 'customer') t.cancelledByClient++;
          else t.cancelledBySalon++;
        }
        continue;
      }
      const hour = Math.floor(instantToLocal(a.startAt.getTime(), tz).minute / 60);
      const cellKey = `${weekday.weekday}-${hour}`;
      const cell =
        busy.get(cellKey) ??
        busy.set(cellKey, { weekday: weekday.weekday, hour, visits: 0 }).get(cellKey)!;
      cell.visits++;
      if (a.source === 'online') totals.online++;
      if (a.status === 'confirmed') totals.upcoming++;
      if (a.status === 'no_show') {
        for (const t of targets) t.noShow++;
        weekday.noShow++;
      }
      if (a.status === 'completed') {
        for (const t of targets) t.completed++;
        if (day) day.completed++;
        weekday.completed++;
        const client = a.customerId
          ? (byClient.get(a.customerId) ??
            byClient.set(a.customerId, { completed: 0, revenueGrosze: 0 }).get(a.customerId)!)
          : null;
        if (a.customerId) {
          clients.add(a.customerId);
          const last = lastVisit.get(a.customerId);
          if (!last || a.startAt > last.startAt) {
            lastVisit.set(a.customerId, { startAt: a.startAt, staff: a.staff });
          }
        }
        if (client) client.completed++;
        if (a.bonusServiceGrosze || a.bonusProductGrosze) {
          bonusPayment.paid++;
          bonusPayment.serviceGrosze += a.bonusServiceGrosze;
          bonusPayment.productsGrosze += a.bonusProductGrosze;
        }
        if (a.tipGrosze > 0) {
          if (!a.tipPaidOut && a.tipMethod !== 'cash')
            unpaidTips.set(a.staff.id, (unpaidTips.get(a.staff.id) ?? 0) + a.tipGrosze);
          tips.totalGrosze += a.tipGrosze;
          tips.visits++;
          const tipRow =
            tipsByStaff.get(a.staff.id) ??
            tipsByStaff.set(a.staff.id, { ...a.staff, tipsGrosze: 0, visits: 0 }).get(a.staff.id)!;
          tipRow.tipsGrosze += a.tipGrosze;
          tipRow.visits++;
        }
        if (a.paidAt) {
          const paid = a.priceGrosze - a.discountGrosze;
          const month = localDate.slice(0, 7);
          const amounts = serviceMonths.get(a.staff.id) ?? new Map<string, Paid[]>();
          const visits = amounts.get(month) ?? [];
          visits.push(rules(localDate).service(paid));
          amounts.set(month, visits);
          serviceMonths.set(a.staff.id, amounts);
          if (client) client.revenueGrosze += paid;
          for (const t of targets) {
            t.paid++;
            t.revenueGrosze += paid;
          }
          totals.discountGrosze += a.discountGrosze;
          const method: PaymentKey = a.paymentMethod ?? 'unknown';

          // A voucher is "other" here, also when only a part was paid with it.
          const voucher = splitVoucherService(a);
          const cash = Math.max(
            0,
            Math.min(a.splitCashGrosze, paid - a.bonusServiceGrosze - voucher),
          );
          if (cash) {
            const row =
              payments.get('cash') ??
              payments.set('cash', { method: 'cash', paid: 0, revenueGrosze: 0 }).get('cash')!;
            row.paid++;
            row.revenueGrosze += cash;
          }
          if (voucher) {
            const row =
              payments.get('other') ??
              payments.set('other', { method: 'other', paid: 0, revenueGrosze: 0 }).get('other')!;
            row.paid++;
            row.revenueGrosze += voucher;
          }
          const prepaid = a.bonusServiceGrosze + cash + voucher;
          if (paid > prepaid || !prepaid) {
            const payment =
              payments.get(method) ??
              payments.set(method, { method, paid: 0, revenueGrosze: 0 }).get(method)!;
            payment.paid++;
            payment.revenueGrosze += paid - prepaid;
          }
          if (day) day.revenueGrosze += paid;
          weekday.revenueGrosze += paid;
        }
      }
    }

    totals.clients = clients.size;
    totals.averageTicketGrosze =
      totals.paid > 0 ? Math.round(totals.revenueGrosze / totals.paid) : 0;
    // The last completed visit before this period also tells us who is new.
    // Use all specialists here, even when the period rows belong to one specialist.
    const previousDay = new Map<string, string>();
    if (clients.size > 0) {
      const earlier = await this.prisma.appointment.groupBy({
        by: ['customerId'],
        where: {
          locationId,
          status: 'completed',
          customerId: { in: [...clients] },
          startAt: { lt: rangeStart },
        },
        _max: { startAt: true },
      });
      for (const { customerId, _max } of earlier) {
        if (customerId && _max.startAt)
          previousDay.set(customerId, instantToLocal(_max.startAt.getTime(), tz).date);
      }
    }
    const newClients = [...clients].filter((id) => !previousDay.has(id));
    totals.newClients = newClients.length;

    // A recommendation can earn a payout in a period without any visits of one's own.
    const { products, paid: productPaid } = await this.products(
      locationId,
      staffIds,
      rangeStart,
      rangeEnd,
      seesPurchases(m),
      tz,
      rules,
    );
    for (const { id, displayName } of products.staff) {
      if (!staff.has(id)) staff.set(id, { id, displayName, name: displayName, ...emptyCounts() });
    }
    // Corrections belong to the salon, outside visit counts and staff payouts.
    const changes = own
      ? []
      : await corrections(this.prisma, locationId, { gte: rangeStart, lt: rangeEnd });
    for (const change of changes) {
      const date = localToday(+change.bill.recordedAt, tz);
      totals.revenueGrosze += change.service;
      products.totalGrosze += change.products;
      days.get(date)!.revenueGrosze += change.service;
      weekdays[isoWeekday(date) - 1]!.revenueGrosze += change.service;
      for (const { method, amount } of change.serviceParts) {
        if (method === 'bonus') {
          bonusPayment.serviceGrosze += amount;
          continue;
        }
        const key = method === 'voucher' ? 'other' : method;
        const payment = payments.get(key) ?? { method: key, paid: 0, revenueGrosze: 0 };
        payment.revenueGrosze += amount;
        payments.set(key, payment);
      }
      bonusPayment.productsGrosze +=
        change.productParts.find((p) => p.method === 'bonus')?.amount ?? 0;
    }
    const commissions = new Map(
      (
        await this.prisma.staffMember.findMany({
          where: { locationId, id: { in: [...staff.keys()] } },
          select: { id: true, commissionPermille: true, productCommissionPermille: true },
        })
      ).map((s) => [s.id, s]),
    );

    const rateFor = await periodRates(
      this.prisma,
      locationId,
      [...staff.keys()],
      tz,
      query.from,
      query.to,
      rules,
    );
    const productRate = await productRateHistory(this.prisma, [...staff.keys()], query.to);
    const staffRows = [...staff.values()].sort(byRevenue).map((s) => {
      const rates = commissions.get(s.id);
      const fixed = rates?.commissionPermille ?? null;
      const months = serviceMonths.get(s.id) ?? new Map<string, Paid[]>();
      const paid = [...months.values()].flat();
      const pay = rateFor.period(s.id, fixed, months);
      return {
        ...s,
        commissionPermille: pay ? pay.permille : fixed,
        commissionGrosze: pay ? pay.commission : commissionGrosze(sumBase(paid), fixed),
        commissionBase: payBase(paid),
        productCommissionPermille: productRate(
          s.id,
          query.to.slice(0, 7),
          rates?.productCommissionPermille ?? 0,
        ),
      };
    });
    const payoutRows = payouts(
      staffRows,
      unpaidTips,
      new Map(products.staff.map((s) => [s.id, s.totalGrosze])),
      productPaid,
      productRate,
    );
    const granularity = query.granularity ?? 'day';

    return {
      location: { id: location.id, name: location.name, timezone: tz, currency: location.currency },
      from: query.from,
      to: query.to,
      scope: own ? 'own' : 'location',
      totals,
      ...(m.role === 'owner' && changes.length
        ? {
            paymentCorrections: changes.map(({ bill, service, products }) => ({
              id: bill.id,
              appointmentId: bill.appointmentId,
              recordedAt: bill.recordedAt.toISOString(),
              actorName: bill.actorName,
              reason: bill.reason,
              amountGrosze: service + products,
            })),
          }
        : {}),
      staff: staffRows.map(
        ({
          id,
          displayName,
          completed,
          noShow,
          revenueGrosze,
          paid,
          cancelledByClient,
          cancelledBySalon,
          commissionPermille,
          commissionGrosze,
        }) => ({
          id,
          displayName,
          completed,
          noShow,
          revenueGrosze,
          paid,
          cancelledByClient,
          cancelledBySalon,
          commissionPercent: permilleToPercent(commissionPermille),
          commissionGrosze,
        }),
      ),
      services: [...services.values()]
        .sort(byRevenue)
        .map(
          ({
            id,
            name,
            completed,
            noShow,
            revenueGrosze,
            paid,
            cancelledByClient,
            cancelledBySalon,
          }) => ({
            id,
            name,
            completed,
            noShow,
            revenueGrosze,
            paid,
            cancelledByClient,
            cancelledBySalon,
          }),
        ),
      // Task 256: only when the price list is grouped — a single "no category" row says nothing.
      categories: [...categories.values()].some((c) => c.id !== null)
        ? [...categories.values()]
            .sort(byRevenue)
            .map(
              ({
                id,
                name,
                completed,
                noShow,
                revenueGrosze,
                paid,
                cancelledByClient,
                cancelledBySalon,
              }) => ({
                id,
                name,
                completed,
                noShow,
                revenueGrosze,
                paid,
                cancelledByClient,
                cancelledBySalon,
              }),
            )
        : [],
      days: [...days.values()],
      // Task 227: how the paid visits were paid, most money first; "unknown" (not said) last.
      ...(!staffIds
        ? {
            cashOnDeliveryGrosze:
              (
                await this.prisma.shopOrder.aggregate({
                  where: {
                    locationId,
                    pickupAt: null,
                    status: 'delivered',
                    deliveredAt: { gte: rangeStart, lt: rangeEnd },
                  },
                  _sum: { totalGrosze: true },
                })
              )._sum.totalGrosze ?? 0,
          }
        : {}),
      ...(await this.counterReport(locationId, staffIds, { gte: rangeStart, lt: rangeEnd })),
      ...(bonusPayment.paid || bonusPayment.serviceGrosze || bonusPayment.productsGrosze
        ? { bonusPayment }
        : {}),
      payments: [...payments.values()].sort(
        (x, y) =>
          Number(x.method === 'unknown') - Number(y.method === 'unknown') ||
          y.revenueGrosze - x.revenueGrosze ||
          y.paid - x.paid,
      ),
      tips: {
        ...tips,
        staff: [...tipsByStaff.values()].sort(
          (x, y) =>
            y.tipsGrosze - x.tipsGrosze ||
            y.visits - x.visits ||
            x.displayName.localeCompare(y.displayName),
        ),
      },
      weekdays,
      products,
      writeOffs: own
        ? { quantity: 0, valueGrosze: 0, items: [] }
        : await this.writeOffs(locationId, rangeStart, rangeEnd),
      deliveries: !seesPurchases(m)
        ? { quantity: 0, costGrosze: null, items: [], suppliers: [] }
        : await this.deliveries(locationId, rangeStart, rangeEnd),
      stocktakes: own
        ? { missingQuantity: 0, missingGrosze: 0, extraQuantity: 0, extraGrosze: 0, items: [] }
        : await this.stocktakes(locationId, rangeStart, rangeEnd),
      idleProducts: own
        ? { quantity: 0, valueGrosze: 0, items: [] }
        : await this.idleProducts(locationId, tz, rangeStart, rangeEnd),
      giftVouchers: own
        ? {
            sold: 0,
            soldGrosze: 0,
            payments: 0,
            paidGrosze: 0,
            activeBalanceGrosze: 0,
            soldByPayment: [],
            expired: 0,
            expiredGrosze: 0,
          }
        : await this.giftVouchers(locationId, tz, rangeStart, rangeEnd, query),
      // Match till-close and till-csv: the reports section does not grant access to a controlled till.
      tillCloses:
        own || (m.role === 'staff' && settlesShifts(location))
          ? { days: [], differenceGrosze: 0 }
          : await this.tillCloses(location, query),
      previous: await this.previous(locationId, staffIds, tz, query),
      occupancy: revenuePerHour(
        await this.occupancy(locationId, staffIds, tz, query, rangeStart, rangeEnd),
        totals.revenueGrosze,
        staff,
      ),
      ratings: await this.ratings(
        locationId,
        staffIds,
        rangeStart,
        rangeEnd,
        seesPrivateReviews(m),
      ),
      rebooking: await this.rebooking(locationId, lastVisit),
      topClients: own ? [] : await this.topClients(byClient),
      unbookedServices: own ? [] : await this.unbookedServices(locationId, rows, rangeEnd),
      leadTime: leadTime(rows, tz),
      cancelNotice: cancelNotice(rows),
      discounts: discounts(rows),
      marketing: await this.marketing(own ? new Set() : clients, rangeStart, rangeEnd),
      busyHours: [...busy.values()].sort((a, b) => a.weekday - b.weekday || a.hour - b.hour),
      newcomers: await this.newcomers(locationId, staffIds, tz, newClients, rangeStart),
      returnInterval: await this.returnInterval(
        locationId,
        staffIds,
        tz,
        clients,
        rows,
        previousDay,
        rangeStart,
        rangeEnd,
      ),
      // Task 263: today's count, whatever the period; not in a specialist's own report.
      overdueClients: own
        ? 0
        : (await dueToComeBack(this.prisma, { locationId, customer: { anonymizedAt: null } })).size,
      // Task 265: clients who did not come in the last 365 days, as of today; not in a
      // specialist's own report.
      noShowClients: own
        ? 0
        : (await missedVisits(this.prisma, { locationId, customer: { anonymizedAt: null } })).size,
      // Task 271: clients who came once and did not come back, as of today; not in a
      // specialist's own report.
      onceClients: own
        ? 0
        : (await cameOnce(this.prisma, { locationId, customer: { anonymizedAt: null } })).size,
      channels: await this.channels(locationId, rows, rangeStart),
      granularity,
      series: timeSeries([...days.values()], granularity),
      ownerEarningsGrosze: own
        ? null
        : ownerEarnings(totals.revenueGrosze, products.totalGrosze, payoutRows),
      amounts: {
        turnoverGrosze: totals.revenueGrosze + products.totalGrosze,
        commissionsGrosze: payoutRows.reduce(
          (sum, p) => sum + p.commissionGrosze + p.productCommissionGrosze,
          0,
        ),
        tipsDueGrosze: payoutRows.reduce((sum, p) => sum + p.tipsGrosze, 0),
        payoutGrosze: payoutRows.reduce((sum, p) => sum + p.payoutGrosze, 0),
      },
      payouts: payoutRows,
      ...(own ? {} : await this.salesTax(location, { gte: rangeStart, lt: rangeEnd })),
      servicesRanking: {
        ...servicesRanking([...services.values()]),
        unsold: own ? [] : await this.unsoldServices(locationId, services, rangeEnd),
      },
    };
  }

  /**
   * RP (08.12): bookable services (active, added before the period ended) with no visit that
   * took place in the period, in price-list order — the bottom of "Najsłabsze usługi".
   */
  private async unsoldServices(
    locationId: string,
    services: Map<string, { completed: number }>,
    rangeEnd: Date,
  ): Promise<SalonReport['servicesRanking']['unsold']> {
    const list = await this.prisma.service.findMany({
      where: { locationId, active: true, createdAt: { lt: rangeEnd } },
      select: {
        id: true,
        name: true,
        priceGrosze: true,
        category: { select: { name: true } },
      },
      orderBy: [{ category: { sortOrder: 'asc' } }, { sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    return list
      .filter((s) => !services.get(s.id)?.completed)
      .map((s) => ({
        id: s.id,
        name: s.name,
        categoryName: s.category?.name ?? null,
        priceGrosze: s.priceGrosze,
      }));
  }

  /**
   * Task Q2: "Skąd przyszli" — where the online bookings of the period came from: the channel the
   * booking page sent with the hold ("qr", "embed", "app", "catalogue", "web", a utm_source), or
   * "unknown" for visits booked before channels were kept. A visit is a new client's when the
   * client had no earlier visit of the salon (whatever its status) before the period's start.
   */
  private async channels(
    locationId: string,
    rows: {
      status: string;
      source: string;
      startAt: Date;
      customerId: string | null;
      channel: string | null;
      channelStaffId: string | null;
    }[],
    rangeStart: Date,
  ): Promise<SalonReport['channels']> {
    const online = rows.filter((a) => a.source === 'online');
    const items = new Map<string, SalonReport['channels']['items'][number]>();
    const byStaff = new Map<string, number>();
    const customerIds = [
      ...new Set(online.map((a) => a.customerId).filter((id): id is string => id !== null)),
    ];
    // Clients with a visit of the salon before the period: not new in this period.
    const earlier = new Set(
      customerIds.length === 0
        ? []
        : (
            await this.prisma.appointment.groupBy({
              where: {
                locationId,
                customerId: { in: customerIds },
                status: { notIn: ['held', 'expired'] },
                startAt: { lt: rangeStart },
              },
              by: ['customerId'],
            })
          ).map((a) => a.customerId!),
    );
    // A client's first visit of the period is the new one; later ones in the period are not.
    const seen = new Set<string>();
    for (const a of [...online].sort((x, y) => x.startAt.getTime() - y.startAt.getTime())) {
      const key = a.channel ?? 'unknown';
      const item = items.get(key) ?? {
        key,
        visits: 0,
        completed: 0,
        cancelled: 0,
        newClients: 0,
      };
      item.visits++;
      if (a.status === 'completed') item.completed++;
      if (a.status === 'cancelled') item.cancelled++;
      if (a.customerId && !earlier.has(a.customerId) && !seen.has(a.customerId)) {
        item.newClients++;
        seen.add(a.customerId);
      }
      items.set(key, item);
      if (a.channel === 'qr' && a.channelStaffId) {
        byStaff.set(a.channelStaffId, (byStaff.get(a.channelStaffId) ?? 0) + 1);
      }
    }
    const names =
      byStaff.size === 0
        ? []
        : await this.prisma.staffMember.findMany({
            where: { id: { in: [...byStaff.keys()] }, locationId },
            select: { id: true, displayName: true },
          });
    const qrStaff = names
      .map((s) => ({ id: s.id, name: s.displayName, visits: byStaff.get(s.id) ?? 0 }))
      .sort((x, y) => y.visits - x.visits || x.name.localeCompare(y.name));
    return {
      online: online.length,
      items: [...items.values()].sort((x, y) => y.visits - x.visits || x.key.localeCompare(y.key)),
      qrStaff,
    };
  }

  /**
   * Task 247: "Co ile dni wracają klienci" — for the clients who came in the period, the days
   * between two visits in a row that took place (on different days), where the later one is in the
   * period: the average and the median. By the specialist of the later visit (in a specialist's
   * own report — only her visits). Counts only.
   */
  private async returnInterval(
    locationId: string,
    staffIds: string[] | null,
    tz: string,
    clients: Set<string>,
    rows: {
      status: string;
      customerId: string | null;
      startAt: Date;
      staff: { id: string; displayName: string };
    }[],
    previousDay: Map<string, string>,
    rangeStart: Date,
    rangeEnd: Date,
  ): Promise<SalonReport['returnInterval']> {
    const all: number[] = [];
    const byStaff = new Map<string, { id: string; displayName: string; days: number[] }>();
    if (clients.size > 0) {
      // The main query is already in (startAt, id) order. A specialist also
      // needs intervening visits to other specialists, but only within this period.
      const visits = staffIds
        ? await this.prisma.appointment.findMany({
            where: {
              locationId,
              customerId: { in: [...clients] },
              status: 'completed',
              startAt: { gte: rangeStart, lt: rangeEnd },
            },
            orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
            select: {
              customerId: true,
              startAt: true,
              staff: { select: { id: true, displayName: true } },
            },
          })
        : rows.filter((a) => a.status === 'completed');
      for (const a of visits) {
        if (!a.customerId) continue;
        const day = instantToLocal(a.startAt.getTime(), tz).date;
        const before = previousDay.get(a.customerId);
        previousDay.set(a.customerId, day);
        if (!before || before === day) continue;
        if (staffIds && !staffIds.includes(a.staff.id)) continue;
        const days = daysBetween(before, day);
        all.push(days);
        const row =
          byStaff.get(a.staff.id) ??
          byStaff.set(a.staff.id, { ...a.staff, days: [] }).get(a.staff.id)!;
        row.days.push(days);
      }
    }
    const summary = (days: number[]) => {
      if (days.length === 0) return { intervals: 0, averageDays: 0, medianDays: 0 };
      const sorted = [...days].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      const median = sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
      return {
        intervals: days.length,
        averageDays: Math.round(days.reduce((sum, d) => sum + d, 0) / days.length),
        medianDays: Math.round(median),
      };
    };
    return {
      ...summary(all),
      staff: [...byStaff.values()]
        .map(({ id, displayName, days }) => ({ id, displayName, ...summary(days) }))
        .sort((a, b) => b.intervals - a.intervals || a.displayName.localeCompare(b.displayName)),
    };
  }

  /**
   * Task 246: "Nowi klienci — czy wrócili" — of the clients whose first visit at this salon took
   * place in the period, how many came again on a later day (any specialist) and how many of the
   * rest have a visit booked for a later day. By specialist: the one of that first visit (in a specialist's
   * own report — only clients whose first visit was hers). Counts only.
   */
  private async newcomers(
    locationId: string,
    staffIds: string[] | null,
    tz: string,
    clients: string[],
    rangeStart: Date,
  ): Promise<SalonReport['newcomers']> {
    const empty = { clients: 0, returned: 0, booked: 0, percent: 0, staff: [] };
    if (clients.length === 0) return empty;
    const visits = await this.prisma.appointment.findMany({
      where: {
        locationId,
        customerId: { in: clients },
        startAt: { gte: rangeStart },
        status: { in: ['confirmed', 'completed'] },
      },
      orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
      select: {
        customerId: true,
        status: true,
        startAt: true,
        staff: { select: { id: true, displayName: true } },
      },
    });
    const firstVisit = new Map<
      string,
      { startAt: Date; staff: { id: string; displayName: string } }
    >();
    for (const a of visits) {
      if (a.customerId && a.status === 'completed' && !firstVisit.has(a.customerId)) {
        firstVisit.set(a.customerId, { startAt: a.startAt, staff: a.staff });
      }
    }
    for (const [customerId, first] of firstVisit) {
      if (first.startAt < rangeStart || (staffIds && !staffIds.includes(first.staff.id))) {
        firstVisit.delete(customerId);
      }
    }
    if (firstVisit.size === 0) return empty;
    const came = new Set<string>();
    const hasBooking = new Set<string>();
    const day = (at: Date) => instantToLocal(at.getTime(), tz).date;
    for (const a of visits) {
      const first = a.customerId ? firstVisit.get(a.customerId) : undefined;
      // A second service on the same day is the same visit, not a return.
      if (!a.customerId || !first || day(a.startAt) <= day(first.startAt)) continue;
      if (a.status === 'completed') came.add(a.customerId);
      else hasBooking.add(a.customerId);
    }
    const staff = new Map<
      string,
      { id: string; displayName: string; clients: number; returned: number; booked: number }
    >();
    let returned = 0;
    let booked = 0;
    for (const [customerId, first] of firstVisit) {
      const row =
        staff.get(first.staff.id) ??
        staff
          .set(first.staff.id, { ...first.staff, clients: 0, returned: 0, booked: 0 })
          .get(first.staff.id)!;
      row.clients++;
      if (came.has(customerId)) {
        returned++;
        row.returned++;
      } else if (hasBooking.has(customerId)) {
        booked++;
        row.booked++;
      }
    }
    return {
      clients: firstVisit.size,
      returned,
      booked,
      percent: Math.round(((returned + booked) / firstVisit.size) * 100),
      staff: [...staff.values()].sort(
        (a, b) => b.clients - a.clients || a.displayName.localeCompare(b.displayName),
      ),
    };
  }

  /**
   * Task 218: "Kolejna wizyta" — of the clients who came in the period, how many have a later
   * visit at this salon (booked, came or did not come; any specialist) after their last visit of
   * the period. By specialist: the one of that last visit. Counts only, no names.
   */
  private async rebooking(
    locationId: string,
    lastVisit: Map<string, { startAt: Date; staff: { id: string; displayName: string } }>,
  ): Promise<SalonReport['rebooking']> {
    const percent = (part: number, whole: number) =>
      whole > 0 ? Math.round((part / whole) * 100) : 0;
    if (lastVisit.size === 0) return { clients: 0, rebooked: 0, percent: 0, staff: [] };
    const latest = new Map(
      (
        await this.prisma.appointment.groupBy({
          by: ['customerId'],
          where: {
            locationId,
            customerId: { in: [...lastVisit.keys()] },
            status: { in: ['confirmed', 'completed', 'no_show'] },
          },
          _max: { startAt: true },
        })
      ).map((g) => [g.customerId, g._max.startAt]),
    );
    const staff = new Map<
      string,
      { id: string; displayName: string; clients: number; rebooked: number }
    >();
    let rebooked = 0;
    for (const [customerId, last] of lastVisit) {
      const row =
        staff.get(last.staff.id) ??
        staff.set(last.staff.id, { ...last.staff, clients: 0, rebooked: 0 }).get(last.staff.id)!;
      row.clients++;
      const next = latest.get(customerId);
      if (next && next > last.startAt) {
        rebooked++;
        row.rebooked++;
      }
    }
    return {
      clients: lastVisit.size,
      rebooked,
      percent: percent(rebooked, lastVisit.size),
      staff: [...staff.values()]
        .map((s) => ({ ...s, percent: percent(s.rebooked, s.clients) }))
        .sort(
          (a, b) =>
            b.clients - a.clients ||
            b.percent - a.percent ||
            a.displayName.localeCompare(b.displayName),
        ),
    };
  }

  /**
   * Task 244: "Zgody na wiadomości" — of the clients who came in the period, how many may get the
   * salon's messages now (their latest marketing answer is "yes"), how many said "yes" for the
   * first time in the period, and how many said "no" later (unsubscribed). Counts only, no names;
   * not in a specialist's own report — consents belong with the client's contacts.
   */
  private async marketing(
    clients: Set<string>,
    rangeStart: Date,
    rangeEnd: Date,
  ): Promise<SalonReport['marketing']> {
    if (clients.size === 0) {
      return { clients: 0, consented: 0, percent: 0, newInPeriod: 0, unsubscribed: 0 };
    }
    const records = await this.prisma.consentRecord.findMany({
      where: { customerId: { in: [...clients] }, type: 'marketing' },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { customerId: true, granted: true, createdAt: true },
    });
    const byClient = new Map<string, { firstYes: Date | null; latest: boolean }>();
    for (const r of records) {
      const row = byClient.get(r.customerId) ?? { firstYes: null, latest: false };
      if (r.granted && !row.firstYes) row.firstYes = r.createdAt;
      row.latest = r.granted;
      byClient.set(r.customerId, row);
    }
    let consented = 0;
    let newInPeriod = 0;
    let unsubscribed = 0;
    for (const row of byClient.values()) {
      if (!row.latest) {
        if (row.firstYes) unsubscribed++;
        continue;
      }
      consented++;
      if (row.firstYes && row.firstYes >= rangeStart && row.firstYes < rangeEnd) newInPeriod++;
    }
    return {
      clients: clients.size,
      consented,
      percent: Math.round((consented / clients.size) * 100),
      newInPeriod,
      unsubscribed,
    };
  }

  /**
   * Task 259: "Usługi bez wizyt" — services clients can book (active) that nobody booked in the
   * period: no visit that was not cancelled. Services added after the period are left out.
   * In price-list order (category, then service). Not in a specialist's own report: the price
   * list is the owner's.
   */
  private async unbookedServices(
    locationId: string,
    rows: { status: string; service: { id: string } }[],
    rangeEnd: Date,
  ): Promise<SalonReport['unbookedServices']> {
    const booked = new Set(rows.filter((a) => a.status !== 'cancelled').map((a) => a.service.id));
    const services = await this.prisma.service.findMany({
      where: { locationId, active: true, createdAt: { lt: rangeEnd } },
      select: {
        id: true,
        name: true,
        priceGrosze: true,
        sortOrder: true,
        createdAt: true,
        category: { select: { name: true, sortOrder: true } },
      },
    });
    return services
      .filter((s) => !booked.has(s.id))
      .sort(
        (a, b) =>
          // Services without a category after the grouped ones, as on the booking page.
          Number(a.category === null) - Number(b.category === null) ||
          (a.category?.sortOrder ?? 0) - (b.category?.sortOrder ?? 0) ||
          (a.category?.name ?? '').localeCompare(b.category?.name ?? '') ||
          a.sortOrder - b.sortOrder ||
          a.createdAt.getTime() - b.createdAt.getTime(),
      )
      .map((s) => ({
        id: s.id,
        name: s.name,
        categoryName: s.category?.name ?? null,
        priceGrosze: s.priceGrosze,
      }));
  }

  /**
   * Task 215: "Najlepsi klienci" — up to 10 clients who brought the most (then came most often),
   * by name only. Not in a specialist's own report: the salon's clients are the owner's.
   */
  private async topClients(
    byClient: Map<string, { completed: number; revenueGrosze: number }>,
  ): Promise<SalonReport['topClients']> {
    const top = [...byClient.entries()]
      .sort(([, a], [, b]) => b.revenueGrosze - a.revenueGrosze || b.completed - a.completed)
      .slice(0, 10);
    if (top.length === 0) return [];
    const names = new Map(
      (
        await this.prisma.customer.findMany({
          where: { id: { in: top.map(([id]) => id) } },
          select: { id: true, name: true },
        })
      ).map((c) => [c.id, c.name]),
    );
    return top
      .map(([id, counts]) => ({ id, name: names.get(id) ?? '', ...counts }))
      .sort(
        (a, b) =>
          b.revenueGrosze - a.revenueGrosze ||
          b.completed - a.completed ||
          a.name.localeCompare(b.name),
      );
  }

  /**
   * Task 213: "Oceny" — the reviews clients left for the visits of the period (by the visit's
   * day, so a review written later still counts for the month of the visit). A specialist with
   * their own report sees only the reviews of their own visits, as on "Opinie".
   */
  private async ratings(
    locationId: string,
    staffIds: string[] | null,
    rangeStart: Date,
    rangeEnd: Date,
    withPrivate: boolean,
  ): Promise<SalonReport['ratings']> {
    const rows = await this.prisma.visitReview.findMany({
      where: {
        locationId,
        // «Prywatna wiadomość»: counted for owners and managers only.
        ...(withPrivate ? {} : { private: false }),
        appointment: { startAt: { gte: rangeStart, lt: rangeEnd } },
        ...(staffIds ? { staffId: { in: staffIds } } : {}),
      },
      select: {
        rating: true,
        staff: { select: { id: true, displayName: true } },
        appointment: { select: { service: { select: { id: true, name: true } } } },
      },
    });
    const oneDecimal = (sum: number, count: number) => Math.round((sum / count) * 10) / 10;
    const stars = [0, 0, 0, 0, 0];
    const staff = new Map<
      string,
      { id: string; displayName: string; sum: number; reviews: number }
    >();
    // Task 421: the same per service (removed services too).
    const services = new Map<string, { id: string; name: string; sum: number; reviews: number }>();
    let sum = 0;
    for (const r of rows) {
      const rating = Math.min(5, Math.max(1, r.rating));
      stars[rating - 1]!++;
      sum += rating;
      const row =
        staff.get(r.staff.id) ??
        staff.set(r.staff.id, { ...r.staff, sum: 0, reviews: 0 }).get(r.staff.id)!;
      row.sum += rating;
      row.reviews++;
      const service = r.appointment.service;
      const byService =
        services.get(service.id) ??
        services.set(service.id, { ...service, sum: 0, reviews: 0 }).get(service.id)!;
      byService.sum += rating;
      byService.reviews++;
    }
    return {
      reviews: rows.length,
      average: rows.length > 0 ? oneDecimal(sum, rows.length) : null,
      stars,
      staff: [...staff.values()]
        .map(({ id, displayName, sum: total, reviews }) => ({
          id,
          displayName,
          reviews,
          average: oneDecimal(total, reviews),
        }))
        .sort(
          (a, b) =>
            b.average - a.average ||
            b.reviews - a.reviews ||
            a.displayName.localeCompare(b.displayName),
        ),
      services: [...services.values()]
        .map(({ id, name, sum: total, reviews }) => ({
          id,
          name,
          reviews,
          average: oneDecimal(total, reviews),
        }))
        .sort(
          (a, b) => b.average - a.average || b.reviews - a.reviews || a.name.localeCompare(b.name),
        ),
    };
  }

  /**
   * Task 141: "Obłożenie" — each specialist's working time in the period (weekly hours or
   * special days, minus vacations and blocked time, the same as free times) and the part of it
   * visits took (booked, came or did not come — the time was reserved either way).
   */
  async occupancy(
    locationId: string,
    staffIds: string[] | null,
    tz: string,
    query: ReportQuery,
    rangeStart: Date,
    rangeEnd: Date,
  ): Promise<OccupancyBase> {
    const visits = await this.prisma.appointment.findMany({
      where: {
        locationId,
        status: { in: ['confirmed', 'completed', 'no_show'] },
        startAt: { lt: rangeEnd },
        endAt: { gt: rangeStart },
        ...(staffIds ? { staffId: { in: staffIds } } : {}),
      },
      select: { staffId: true, startAt: true, endAt: true },
    });
    const withVisits = [...new Set(visits.map((v) => v.staffId))];
    const staff = await this.prisma.staffMember.findMany({
      where: {
        locationId,
        ...(staffIds ? { id: { in: staffIds } } : {}),
        OR: [{ active: true }, { id: { in: withVisits } }],
      },
      select: { id: true, displayName: true },
      orderBy: [{ sortOrder: 'asc' }, { displayName: 'asc' }],
    });
    const ids = staff.map((s) => s.id);
    const [weekly, overrides, timeOff, blocks] = await Promise.all([
      this.prisma.workingHours.findMany({ where: { staffId: { in: ids } } }),
      this.prisma.workingHoursOverride.findMany({
        where: {
          staffId: { in: ids },
          date: {
            gte: new Date(`${query.from}T00:00:00Z`),
            lte: new Date(`${query.to}T00:00:00Z`),
          },
        },
      }),
      this.prisma.timeOff.findMany({
        where: { staffId: { in: ids }, startsAt: { lt: rangeEnd }, endsAt: { gt: rangeStart } },
      }),
      this.prisma.timeBlock.findMany({
        where: {
          locationId,
          deletedAt: null,
          OR: [{ staffId: { in: ids } }, { staffId: null }],
          startAt: { lt: rangeEnd },
          endAt: { gt: rangeStart },
        },
        select: { staffId: true, startAt: true, endAt: true },
      }),
    ]);

    const rows = staff.map((s) => {
      const week = new Map<number, LocalInterval[]>();
      for (const row of weekly.filter((w) => w.staffId === s.id)) {
        week.set(row.weekday, [...(week.get(row.weekday) ?? []), row]);
      }
      const special = new Map<string, LocalInterval[]>();
      for (const row of overrides.filter((o) => o.staffId === s.id)) {
        const date = row.date.toISOString().slice(0, 10);
        special.set(date, [...(special.get(date) ?? []), row]);
      }
      const away: InstantRange[] = [
        ...timeOff
          .filter((t) => t.staffId === s.id)
          .map((t) => ({ start: t.startsAt.getTime(), end: t.endsAt.getTime() })),
        ...blocks
          .filter((b) => b.staffId === s.id || b.staffId === null)
          .map((b) => ({ start: b.startAt.getTime(), end: b.endAt.getTime() })),
      ];
      const result = occupancy(
        { weekly: week, overrides: special, away },
        visits
          .filter((v) => v.staffId === s.id)
          .map((v) => ({ start: v.startAt.getTime(), end: v.endAt.getTime() })),
        query.from,
        query.to,
        tz,
      );
      return { id: s.id, displayName: s.displayName, ...result, percent: occupancyPercent(result) };
    });

    const total = {
      workMinutes: rows.reduce((sum, r) => sum + r.workMinutes, 0),
      bookedMinutes: rows.reduce((sum, r) => sum + r.bookedMinutes, 0),
    };
    return {
      ...total,
      percent: occupancyPercent(total),
      staff: rows
        .filter((r) => r.workMinutes > 0 || withVisits.includes(r.id))
        .sort((a, b) => b.percent - a.percent || b.bookedMinutes - a.bookedMinutes),
    };
  }

  /**
   * Task 31: the same number of days just before the period, to compare with — "this month so
   * far" (1–4 Nov) is compared with 28–31 Oct. Only what the comparison needs.
   */
  private async previous(
    locationId: string,
    staffIds: string[] | null,
    tz: string,
    query: ReportQuery,
  ): Promise<SalonReport['previous']> {
    const length = datesBetween(query.from, query.to).length;
    const from = addDays(query.from, -length);
    const to = addDays(query.from, -1);
    const bills = await this.prisma.appointment.findMany({
      where: {
        locationId,
        OR: [{ status: { in: ['completed', 'no_show'] } }, { paymentCorrections: { some: {} } }],
        startAt: {
          gte: new Date(zonedToInstant(from, 0, tz)),
          lt: new Date(zonedToInstant(query.from, 0, tz)),
        },
        ...(staffIds ? { staffId: { in: staffIds } } : {}),
      },
      select: {
        paymentCorrections: originalBill,
        status: true,
        priceGrosze: true,
        discountGrosze: true,
        paidAt: true,
        customerId: true,
      },
    });
    const rows = bills.map(asPosted);
    const clients = new Set<string>();
    const result = { from, to, completed: 0, noShow: 0, paid: 0, revenueGrosze: 0, clients: 0 };
    for (const a of rows) {
      if (a.status === 'no_show') {
        result.noShow++;
        continue;
      }
      result.completed++;
      if (a.customerId) clients.add(a.customerId);
      if (a.paidAt) {
        result.paid++;
        result.revenueGrosze += a.priceGrosze - a.discountGrosze;
      }
    }
    const averageTicketGrosze =
      result.paid > 0 ? Math.round(result.revenueGrosze / result.paid) : 0;
    if (!staffIds) {
      const changes = await corrections(this.prisma, locationId, {
        gte: new Date(zonedToInstant(from, 0, tz)),
        lt: new Date(zonedToInstant(query.from, 0, tz)),
      });
      for (const change of changes) result.revenueGrosze += change.service;
    }
    result.clients = clients.size;
    return {
      ...result,
      averageTicketGrosze,
    };
  }

  /**
   * Task 391: "CSV wypłat" — each specialist with a visit or sale in the period: visits, revenue,
   * commission, tips and the total to pay out. Owners and managers of the location only.
   */
  async payoutCsv(
    m: MembershipContext,
    userId: string,
    locationId: string,
    query: ReportQuery,
    locale: CsvLocale,
  ): Promise<{ csv: string; fileName: string }> {
    const location = await this.access.writable(m, locationId, 'viewReports');
    const report = await this.get(m, userId, locationId, query);
    const tips = new Map(report.payouts.map((s) => [s.staffId, s.tipsGrosze]));
    const payoutRows = new Map(report.payouts.map((p) => [p.staffId, p]));
    const csv = payoutCsv(
      report.staff.map((s) => ({
        staff: s.displayName,
        completed: s.completed,
        paid: s.paid,
        revenueGrosze: s.revenueGrosze,
        commissionPercent: s.commissionPercent,
        commissionGrosze: s.commissionGrosze,
        productsGrosze: payoutRows.get(s.id)?.productsGrosze ?? 0,
        productCommissionPercent: payoutRows.get(s.id)?.productCommissionPercent ?? null,
        productCommissionGrosze: payoutRows.get(s.id)?.productCommissionGrosze ?? 0,
        tipsGrosze: tips.get(s.id) ?? 0,
      })),
      locale,
    );
    return { csv, fileName: `payout-${location.slug}-${query.from}-${query.to}.csv` };
  }

  /**
   * Task 422: every product sold at the visits of the period as CSV (same access as the report —
   * a specialist with own results gets only their credited sales), oldest visit first.
   */
  async productsCsv(
    m: MembershipContext,
    userId: string,
    locationId: string,
    query: ReportQuery,
    locale: CsvLocale,
  ): Promise<{ csv: string; fileName: string }> {
    const { location, staffIds, rangeStart, rangeEnd } = await this.scope(
      m,
      userId,
      locationId,
      query,
    );
    const sales = await this.prisma.productSale.findMany({
      where: salesInPeriod(locationId, staffIds, rangeStart, rangeEnd),
      select: {
        saleStaff: staffName,
        withoutStaff: true,
        createdAt: true,
        name: true,
        quantity: true,
        unitPriceGrosze: true,
        unitCostGrosze: true,
        appointmentId: true,
        counterSaleId: true,
        appointment: { select: { startAt: true, staff: staffName, productTaxGrosze: true } },
        counterSale: {
          select: {
            paymentMethod: true,
            productTaxGrosze: true,
            voucherUse: { select: { id: true } },
          },
        },
        orderItem: {
          select: { orderId: true, order: { select: { productTaxGrosze: true } } },
        },
      },
      orderBy: [{ appointment: { startAt: 'asc' } }, { createdAt: 'asc' }, { id: 'asc' }],
    });
    const rules = await vatHistory(this.prisma, locationId);
    // The tax of each bill, split over its products; a specialist's file may miss some of them.
    const taxes =
      addsSalesTax(location) && !staffIds
        ? splitTax(
            sales.map((s) => ({
              bill: s.appointmentId ?? s.counterSaleId ?? s.orderItem?.orderId ?? '',
              tax: (s.appointment ?? s.counterSale ?? s.orderItem?.order)?.productTaxGrosze ?? 0,
              amount: s.quantity * s.unitPriceGrosze,
            })),
          )
        : null;
    const csv = productsCsv(
      sales.map((s, index) => {
        const local = instantToLocal(
          (s.appointment?.startAt ?? s.createdAt).getTime(),
          location.timezone,
        );
        return {
          date: local.date,
          time: local.time,
          staff: creditedStaff(s, s.appointment?.staff ?? null)?.displayName ?? '',
          product: s.name,
          quantity: s.quantity,
          unitPriceGrosze: s.unitPriceGrosze,
          unitCostGrosze: s.unitCostGrosze,
          vatGrosze: rules(local.date).products.vat(s.quantity * s.unitPriceGrosze),
          counterMethod: s.counterSale?.paymentMethod ?? null,
          ...(taxes ? { salesTaxGrosze: taxes[index] } : {}),
          counterVoucher: !!s.counterSale?.voucherUse,
        };
      }),
      locale,
      seesPurchases(m),
    );
    return { csv, fileName: `products-${location.slug}-${query.from}-${query.to}.csv` };
  }

  /**
   * Task 454: every change of the pieces in stock in the period as CSV, oldest first. The salon's
   * stock is for owners and managers only: a specialist (even with own results) gets 403.
   */
  async stockHistoryCsv(
    m: MembershipContext,
    userId: string,
    locationId: string,
    query: ReportQuery,
    locale: CsvLocale,
  ): Promise<{ csv: string; fileName: string }> {
    const { location, own, rangeStart, rangeEnd } = await this.scope(m, userId, locationId, query);
    if (own) throw forbidden();
    const rows = await this.prisma.stockMovement.findMany({
      where: { createdAt: { gte: rangeStart, lt: rangeEnd }, ...stockAt(locationId) },
      select: {
        kind: true,
        change: true,
        quantityAfter: true,
        note: true,
        createdAt: true,
        createdByUserId: true,
        product: { select: { name: true } },
        archivedProduct: { select: { name: true } },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const userIds = [
      ...new Set(rows.flatMap((r) => (r.createdByUserId ? [r.createdByUserId] : []))),
    ];
    const users = await this.prisma.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, name: true },
    });
    const names = new Map(users.map((u) => [u.id, u.name]));
    const csv = stockHistoryCsv(
      rows.map((r) => {
        const local = instantToLocal(r.createdAt.getTime(), location.timezone);
        return {
          date: local.date,
          time: local.time,
          product: stockProduct(r).name,
          kind: r.kind,
          change: r.change,
          quantityAfter: r.quantityAfter,
          byName: (r.createdByUserId && names.get(r.createdByUserId)) || null,
          note: r.note,
        };
      }),
      locale,
    );
    return { csv, fileName: `stock-history-${location.slug}-${query.from}-${query.to}.csv` };
  }

  /** Task 30: every visit of the period as CSV (same access as the report), oldest first. */
  async visitsCsv(
    m: MembershipContext,
    userId: string,
    locationId: string,
    query: ReportQuery,
    locale: CsvLocale,
  ): Promise<{ csv: string; fileName: string }> {
    const { location, staffIds, rangeStart, rangeEnd } = await this.scope(
      m,
      userId,
      locationId,
      query,
    );
    const bills = await this.prisma.appointment.findMany({
      where: {
        locationId,
        status: { notIn: ['held', 'expired'] },
        startAt: { gte: rangeStart, lt: rangeEnd },
        ...(staffIds ? { staffId: { in: staffIds } } : {}),
      },
      select: {
        paymentCorrections: originalBill,
        status: true,
        source: true,
        startAt: true,
        priceGrosze: true,
        discountGrosze: true,
        tierDiscountGrosze: true,
        listPriceGrosze: true,
        paidAt: true,
        paymentMethod: true,
        tipGrosze: true,
        cancelledBy: true,
        cancelledAt: true,
        customer: { select: { name: true } },
        staff: { select: { id: true, displayName: true, commissionPermille: true } },
        service: { select: { name: true, category: { select: { name: true } } } },
        productSales: {
          where: staffIds ? ownSales(staffIds) : undefined,
          select: { quantity: true, unitPriceGrosze: true },
        },
        voucherUses: { where: { undoneAt: null }, select: { amountGrosze: true } },
        serviceTaxGrosze: true,
        productTaxGrosze: true,
      },
      orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
    });
    const rows = bills.map(asPosted);
    const rules = await vatHistory(this.prisma, locationId);
    const rates = await periodRates(
      this.prisma,
      locationId,
      [...new Set(rows.map((a) => a.staff.id))],
      location.timezone,
      query.from,
      query.to,
      rules,
    );
    const running = new Map<string, Paid[]>();
    const csv = visitsCsv(
      rows.map((a) => {
        const local = instantToLocal(a.startAt.getTime(), location.timezone);
        const paid = a.priceGrosze - a.discountGrosze;
        const amount = rules(local.date).service(paid);
        let commission = a.paidAt
          ? commissionGrosze(amount.base, a.staff.commissionPermille)
          : null;
        if (a.paidAt && a.status === 'completed') {
          const month = local.date.slice(0, 7);
          const key = a.staff.id + month;
          const before = running.get(key) ?? [];
          const pay = rates.calculate(a.staff.id, month, [amount], before);
          if (pay) commission = pay.commission;
          running.set(key, [...before, amount]);
        }
        const cancelled =
          a.status === 'cancelled' && a.cancelledAt
            ? instantToLocal(a.cancelledAt.getTime(), location.timezone)
            : null;
        return {
          date: local.date,
          time: local.time,
          staff: a.staff.displayName,
          service: a.service.name,
          client: a.customer?.name ?? null,
          status: a.status as 'confirmed' | 'completed' | 'no_show' | 'cancelled',
          cancelledBy: a.cancelledBy,
          online: a.source === 'online',
          priceGrosze: a.priceGrosze,
          discountGrosze: a.discountGrosze,
          paid: a.paidAt !== null,
          method: a.paymentMethod,
          tipGrosze: a.tipGrosze,
          category: a.service.category?.name ?? null,
          cancelledAt: cancelled ? `${cancelled.date} ${cancelled.time}` : null,
          tierDiscountGrosze: a.tierDiscountGrosze,
          happyHourGrosze:
            a.listPriceGrosze === null ? 0 : Math.max(0, a.listPriceGrosze - a.priceGrosze),
          commissionGrosze: commission,
          productsGrosze: a.productSales.reduce(
            (sum, p) => sum + p.quantity * p.unitPriceGrosze,
            0,
          ),
          voucherGrosze: a.voucherUses.reduce((sum, u) => sum + u.amountGrosze, 0),
          ...(addsSalesTax(location) ? { salesTaxGrosze: sumTax(a) } : {}),
        };
      }),
      locale,
    );
    await this.audit.record({
      organizationId: m.organizationId,
      actorUserId: userId,
      action: 'visits.exported',
      entityType: 'location',
      entityId: locationId,
      metadata: { from: query.from, to: query.to, count: rows.length },
    });
    return { csv, fileName: `visits-${location.slug}-${query.from}-${query.to}.csv` };
  }

  /** Task 233: the days of the period whose till was counted (task 232). */
  private async tillCloses(
    location: Location,
    query: ReportQuery,
  ): Promise<SalonReport['tillCloses']> {
    const locationId = location.id;
    const rows = await this.prisma.tillClose.findMany({
      where: {
        locationId,
        date: { gte: new Date(`${query.from}T00:00:00Z`), lte: new Date(`${query.to}T00:00:00Z`) },
      },
      orderBy: { date: 'asc' },
    });
    // Task 237: cash put in or taken out on those days (task 236).
    const movements = await this.prisma.tillMovement.groupBy({
      by: ['date', 'kind'],
      where: { locationId, removedAt: null, date: { in: rows.map((r) => r.date) } },
      _sum: { amountGrosze: true },
    });
    const moved = (date: Date, kind: 'in' | 'out') =>
      movements.find((mv) => mv.date.getTime() === date.getTime() && mv.kind === kind)?._sum
        .amountGrosze ?? 0;
    const days = rows.map((r) => ({
      date: r.date.toISOString().slice(0, 10),
      expectedCashGrosze: r.expectedCashGrosze,
      countedCashGrosze: r.countedCashGrosze,
      differenceGrosze: r.countedCashGrosze - r.expectedCashGrosze,
      cashInGrosze: moved(r.date, 'in'),
      cashOutGrosze: moved(r.date, 'out'),
      nonCashGrosze: 0,
    }));
    // Task 553: what each counted day brought not in cash (task 552) — to check with the terminal.
    await Promise.all(
      days.map(async (d) => {
        const rows = await otherPaymentsOfDay(this.prisma, location, d.date);
        d.nonCashGrosze = rows.reduce((sum, r) => sum + r.totalGrosze, 0);
      }),
    );
    return { days, differenceGrosze: days.reduce((sum, d) => sum + d.differenceGrosze, 0) };
  }

  /**
   * Task 394: products sold at the visits of the period, by product and by specialist.
   * Task 471: and by the product's supplier today (whole salon only).
   */
  private async products(
    locationId: string,
    staffIds: string[] | null,
    rangeStart: Date,
    rangeEnd: Date,
    includePurchases: boolean,
    timezone: string,
    rulesAt: VatHistory,
  ): Promise<{ products: SalonReport['products']; paid: Map<string, ProductPaid[]> }> {
    const sales = await this.prisma.productSale.findMany({
      where: salesInPeriod(locationId, staffIds, rangeStart, rangeEnd),
      select: {
        saleStaff: staffName,
        withoutStaff: true,
        createdAt: true,
        name: true,
        quantity: true,
        unitPriceGrosze: true,
        unitCostGrosze: true,
        product: { select: { supplier: true } },
        appointment: { select: { startAt: true, staff: staffName } },
      },
    });
    // Each specialist's sales with what the percent is taken from.
    const paid = new Map<string, ProductPaid[]>();
    // Task 471: by supplier — the key is the name in lower case, '' for products without one.
    const suppliers = new Map<
      string,
      {
        supplier: string | null;
        quantity: number;
        totalGrosze: number;
        marginGrosze: number | null;
      }
    >();
    const items = new Map<
      string,
      { name: string; quantity: number; totalGrosze: number; marginGrosze: number | null }
    >();
    // Task 449: "Marża" — what the salon paid stays with the owner (not in an own report).
    const margin: NonNullable<SalonReport['products']['margin']> = {
      quantity: 0,
      salesGrosze: 0,
      costGrosze: 0,
      marginGrosze: 0,
    };
    const staff = new Map<
      string,
      { id: string; displayName: string; quantity: number; totalGrosze: number }
    >();
    let totalGrosze = 0;
    let quantity = 0;
    for (const s of sales) {
      const sum = s.quantity * s.unitPriceGrosze;
      totalGrosze += sum;
      quantity += s.quantity;
      const item =
        items.get(s.name) ??
        items
          .set(s.name, { name: s.name, quantity: 0, totalGrosze: 0, marginGrosze: null })
          .get(s.name)!;
      item.quantity += s.quantity;
      item.totalGrosze += sum;
      const date = instantToLocal((s.appointment?.startAt ?? s.createdAt).getTime(), timezone).date;
      const rules = rulesAt(date);
      // The purchase price is without VAT for a salon that pays it, so the sale is counted so too.
      const vat = rules.products.vat(sum);
      const cost =
        !includePurchases || s.unitCostGrosze === null ? null : s.quantity * s.unitCostGrosze;
      const earned = cost === null ? null : sum - vat - cost;
      if (cost !== null && earned !== null) {
        item.marginGrosze = (item.marginGrosze ?? 0) + earned;
        margin.quantity += s.quantity;
        margin.salesGrosze += sum - vat;
        margin.costGrosze += cost;
        margin.marginGrosze += earned;
        if (vat) margin.withoutVat = true;
      }
      if (includePurchases) {
        const name = s.product?.supplier?.trim() || null;
        const key = name?.toLocaleLowerCase() ?? '';
        const group =
          suppliers.get(key) ??
          suppliers
            .set(key, { supplier: name, quantity: 0, totalGrosze: 0, marginGrosze: null })
            .get(key)!;
        group.quantity += s.quantity;
        group.totalGrosze += sum;
        if (earned !== null) group.marginGrosze = (group.marginGrosze ?? 0) + earned;
      }
      const who = creditedStaff(s, s.appointment?.staff ?? null);
      if (!who) continue;
      const row =
        staff.get(who.id) ??
        staff.set(who.id, { ...who, quantity: 0, totalGrosze: 0 }).get(who.id)!;
      row.quantity += s.quantity;
      row.totalGrosze += sum;
      const sold = paid.get(who.id) ?? [];
      sold.push({ ...rules.product(sum), month: date.slice(0, 7) });
      paid.set(who.id, sold);
    }
    const byMoney =
      <T extends { totalGrosze: number; quantity: number }>(name: (row: T) => string) =>
      (a: T, b: T) =>
        b.totalGrosze - a.totalGrosze || b.quantity - a.quantity || name(a).localeCompare(name(b));
    const products = {
      totalGrosze,
      quantity,
      items: [...items.values()].sort(byMoney((r) => r.name)),
      staff: [...staff.values()].sort(byMoney((r) => r.displayName)),
      margin: margin.quantity > 0 ? margin : null,
      suppliers: [...suppliers.values()].sort(
        (a, b) =>
          Number(a.supplier === null) - Number(b.supplier === null) ||
          byMoney<{ supplier: string | null; quantity: number; totalGrosze: number }>(
            (r) => r.supplier ?? '',
          )(a, b),
      ),
    };
    return { products, paid };
  }

  /** Products sold over the counter by payment method; a specialist's report has only their own. */
  /** Left out outside the USA. */
  private async salesTax(
    location: Location,
    period: { gte: Date; lt: Date },
  ): Promise<Pick<SalonReport, 'salesTax'>> {
    const salesTax = await salesTaxCollected(this.prisma, location, period);
    return salesTax ? { salesTax } : {};
  }

  private async counterReport(
    locationId: string,
    staffIds: string[] | null,
    period: { gte: Date; lt: Date },
  ): Promise<Pick<SalonReport, 'counterSales'>> {
    const { sales, byMethod, totalGrosze } = await counterSales(
      this.prisma,
      locationId,
      period,
      staffIds ? { lines: { some: { saleStaffId: { in: staffIds } } } } : {},
    );
    if (!sales.length) return {};
    return {
      counterSales: {
        sales: sales.length,
        totalGrosze,
        payments: [...byMethod]
          .map(([method, amountGrosze]) => ({ method, amountGrosze }))
          .sort((a, b) => b.amountGrosze - a.amountGrosze),
      },
    };
  }

  /** Task 446: "Odpisy z magazynu" — pieces written off in the period, at today's prices. */
  private async writeOffs(
    locationId: string,
    rangeStart: Date,
    rangeEnd: Date,
  ): Promise<SalonReport['writeOffs']> {
    const rows = await this.prisma.stockMovement.findMany({
      where: {
        kind: 'write_off',
        createdAt: { gte: rangeStart, lt: rangeEnd },
        ...stockAt(locationId),
      },
      select: {
        change: true,
        product: { select: { id: true, name: true, priceGrosze: true } },
        archivedProduct: { select: { id: true, name: true, priceGrosze: true } },
      },
    });
    const items = new Map<string, { name: string; quantity: number; valueGrosze: number }>();
    let quantity = 0;
    let valueGrosze = 0;
    for (const r of rows) {
      const product = stockProduct(r);
      const pieces = -r.change;
      const value = pieces * product.priceGrosze;
      quantity += pieces;
      valueGrosze += value;
      const item =
        items.get(product.id) ??
        items.set(product.id, { name: product.name, quantity: 0, valueGrosze: 0 }).get(product.id)!;
      item.quantity += pieces;
      item.valueGrosze += value;
    }
    return {
      quantity,
      valueGrosze,
      items: [...items.values()].sort(
        (a, b) =>
          b.quantity - a.quantity || b.valueGrosze - a.valueGrosze || a.name.localeCompare(b.name),
      ),
    };
  }

  /** Task 452: "Dostawy na magazyn" — pieces delivered in the period, at the price of each delivery (N72). */
  private async deliveries(
    locationId: string,
    rangeStart: Date,
    rangeEnd: Date,
  ): Promise<SalonReport['deliveries']> {
    const rows = await this.prisma.stockMovement.findMany({
      where: {
        kind: 'delivery',
        createdAt: { gte: rangeStart, lt: rangeEnd },
        ...stockAt(locationId),
      },
      select: {
        change: true,
        costGrosze: true,
        deliveryLine: { select: { delivery: { select: { supplier: true } } } },
        product: { select: { id: true, name: true, supplier: true } },
        archivedProduct: { select: { id: true, name: true, supplier: true } },
      },
    });
    const items = new Map<string, { name: string; quantity: number; costGrosze: number | null }>();
    // Task 467: by supplier — the key is the name in lower case, '' for products without one.
    const suppliers = new Map<
      string,
      { supplier: string | null; quantity: number; costGrosze: number | null }
    >();
    let quantity = 0;
    let costGrosze: number | null = null;
    for (const r of rows) {
      const product = stockProduct(r);
      const pieces = r.change;
      const cost = r.costGrosze === null ? null : Number(r.costGrosze);
      quantity += pieces;
      if (cost !== null) costGrosze = (costGrosze ?? 0) + cost;
      const item =
        items.get(product.id) ??
        items
          .set(product.id, {
            name: product.name,
            quantity: 0,
            costGrosze: null,
          })
          .get(product.id)!;
      item.quantity += pieces;
      if (cost !== null) item.costGrosze = (item.costGrosze ?? 0) + cost;
      const name = (r.deliveryLine?.delivery.supplier ?? product.supplier)?.trim() || null;
      const key = name?.toLocaleLowerCase() ?? '';
      const group =
        suppliers.get(key) ??
        suppliers.set(key, { supplier: name, quantity: 0, costGrosze: null }).get(key)!;
      group.quantity += pieces;
      if (cost !== null) group.costGrosze = (group.costGrosze ?? 0) + cost;
    }
    return {
      quantity,
      costGrosze,
      items: [...items.values()].sort(
        (a, b) =>
          b.quantity - a.quantity ||
          (b.costGrosze ?? 0) - (a.costGrosze ?? 0) ||
          a.name.localeCompare(b.name),
      ),
      suppliers: [...suppliers.values()].sort(
        (a, b) =>
          Number(a.supplier === null) - Number(b.supplier === null) ||
          b.quantity - a.quantity ||
          (b.costGrosze ?? 0) - (a.costGrosze ?? 0) ||
          (a.supplier ?? '').localeCompare(b.supplier ?? ''),
      ),
    };
  }

  /** Task 459: "Różnice inwentaryzacji" — pieces missing or extra at the period's stocktakes. */
  private async stocktakes(
    locationId: string,
    rangeStart: Date,
    rangeEnd: Date,
  ): Promise<SalonReport['stocktakes']> {
    const rows = await this.prisma.stockMovement.findMany({
      where: {
        kind: 'stocktake',
        createdAt: { gte: rangeStart, lt: rangeEnd },
        ...stockAt(locationId),
      },
      select: {
        change: true,
        product: { select: { id: true, name: true, priceGrosze: true } },
        archivedProduct: { select: { id: true, name: true, priceGrosze: true } },
      },
    });
    const items = new Map<string, SalonReport['stocktakes']['items'][number]>();
    const total = { missingQuantity: 0, missingGrosze: 0, extraQuantity: 0, extraGrosze: 0 };
    for (const r of rows) {
      const product = stockProduct(r);
      const item =
        items.get(product.id) ??
        items
          .set(product.id, {
            name: product.name,
            missing: 0,
            extra: 0,
            missingGrosze: 0,
            extraGrosze: 0,
          })
          .get(product.id)!;
      const value = Math.abs(r.change) * product.priceGrosze;
      if (r.change < 0) {
        item.missing -= r.change;
        item.missingGrosze += value;
        total.missingQuantity -= r.change;
        total.missingGrosze += value;
      } else {
        item.extra += r.change;
        item.extraGrosze += value;
        total.extraQuantity += r.change;
        total.extraGrosze += value;
      }
    }
    return {
      ...total,
      items: [...items.values()].sort(
        (a, b) => b.missing + b.extra - (a.missing + a.extra) || a.name.localeCompare(b.name),
      ),
    };
  }

  /**
   * Task 460: "Leżą bez sprzedaży" — counted, active products with pieces on the shelf that no
   * visit of the period sold; with the day they were last sold before it.
   */
  /**
   * Task 493: "Bony podarunkowe" — vouchers sold in the period (cancelled ones left out), the
   * payments taken with any voucher in the period, and what is left today on the vouchers that
   * may still be used.
   * Task 551: the vouchers sold by how the client paid for them, and what was left on the
   * vouchers whose last day fell in the period and has passed ("Przepadło").
   */
  private async giftVouchers(
    locationId: string,
    tz: string,
    rangeStart: Date,
    rangeEnd: Date,
    query: ReportQuery,
  ): Promise<SalonReport['giftVouchers']> {
    const sold = await this.prisma.giftVoucher.aggregate({
      where: { locationId, cancelledAt: null, createdAt: { gte: rangeStart, lt: rangeEnd } },
      _count: { _all: true },
      _sum: { amountGrosze: true },
    });
    const paid = await this.prisma.giftVoucherUse.aggregate({
      where: {
        voucher: { locationId },
        createdAt: { gte: rangeStart, lt: rangeEnd },
        // Task 530: an undone payment was a mistake, not a payment.
        undoneAt: null,
        // A rest given in cash paid for nothing.
        cashOut: false,
      },
      _count: { _all: true },
      _sum: { amountGrosze: true },
    });
    // Checkout restores the voucher balance immediately. Keep its original redemption
    // and post the credit on the day the refund was recorded.
    const period = { gte: rangeStart, lt: rangeEnd };
    const refunded = { locationId, refunded: true, checkoutVoucherGrosze: { gt: 0 } };
    const original = await this.prisma.visitPaymentCorrection.aggregate({
      where: { ...refunded, paidAt: period },
      _count: { _all: true },
      _sum: { checkoutVoucherGrosze: true },
    });
    const returned = await this.prisma.visitPaymentCorrection.aggregate({
      where: { ...refunded, recordedAt: period },
      _sum: { checkoutVoucherGrosze: true },
    });
    const today = new Date(`${localToday(Date.now(), tz)}T00:00:00.000Z`);
    const active = await this.prisma.giftVoucher.aggregate({
      where: {
        locationId,
        cancelledAt: null,
        balanceGrosze: { gt: 0 },
        OR: [{ validUntil: null }, { validUntil: { gte: today } }],
      },
      _sum: { balanceGrosze: true },
    });
    const byMethod = await this.prisma.giftVoucher.groupBy({
      by: ['paymentMethod'],
      where: { locationId, cancelledAt: null, createdAt: { gte: rangeStart, lt: rangeEnd } },
      _count: { _all: true },
      _sum: { amountGrosze: true },
    });
    const soldByPayment = byMethod
      .map((g) => ({
        method: (g.paymentMethod ?? 'unknown') as PaymentKey,
        sold: g._count._all,
        soldGrosze: g._sum.amountGrosze ?? 0,
      }))
      .sort(
        (x, y) =>
          Number(x.method === 'unknown') - Number(y.method === 'unknown') ||
          y.soldGrosze - x.soldGrosze ||
          x.method.localeCompare(y.method),
      );
    // The last day is in the salon's own dates; it has passed when it is before today.
    const lastDay = new Date(`${query.to}T00:00:00.000Z`);
    const expired = await this.prisma.giftVoucher.aggregate({
      where: {
        locationId,
        cancelledAt: null,
        balanceGrosze: { gt: 0 },
        validUntil: {
          gte: new Date(`${query.from}T00:00:00.000Z`),
          lte: lastDay,
          lt: today,
        },
      },
      _count: { _all: true },
      _sum: { balanceGrosze: true },
    });
    return {
      sold: sold._count._all,
      soldGrosze: sold._sum.amountGrosze ?? 0,
      payments: paid._count._all + original._count._all,
      paidGrosze:
        (paid._sum.amountGrosze ?? 0) +
        (original._sum.checkoutVoucherGrosze ?? 0) -
        (returned._sum.checkoutVoucherGrosze ?? 0),
      activeBalanceGrosze: active._sum.balanceGrosze ?? 0,
      soldByPayment,
      expired: expired._count._all,
      expiredGrosze: expired._sum.balanceGrosze ?? 0,
    };
  }

  private async idleProducts(
    locationId: string,
    tz: string,
    rangeStart: Date,
    rangeEnd: Date,
  ): Promise<SalonReport['idleProducts']> {
    // A visit sale belongs to the visit date, other sales to their creation date.
    // Ignore later sales and keep only products with no sales in the period.
    const products = await this.prisma.$queryRaw<
      {
        name: string;
        stock: number;
        price: number;
        last: Date | null;
      }[]
    >`
      SELECT p.name, p.stock_quantity AS stock, p.price_grosze AS price,
             MAX(COALESCE(a.start_at, s.created_at)) FILTER (
               WHERE COALESCE(a.start_at, s.created_at) < ${rangeStart}
             ) AS last
      FROM product p
      LEFT JOIN product_sale s ON s.product_id = p.id AND s.location_id = p.location_id
      LEFT JOIN appointment a ON a.id = s.appointment_id
      WHERE p.location_id = ${locationId}::uuid AND p.active AND p.stock_quantity > 0
      GROUP BY p.id
      HAVING COUNT(*) FILTER (
        WHERE COALESCE(a.start_at, s.created_at) >= ${rangeStart}
          AND COALESCE(a.start_at, s.created_at) < ${rangeEnd}
      ) = 0
    `;
    const items = products.map(({ name, stock, price, last }) => ({
      name,
      stock,
      valueGrosze: stock * price,
      lastSoldOn: last ? instantToLocal(last.getTime(), tz).date : null,
    }));
    return {
      quantity: items.reduce((sum, i) => sum + i.stock, 0),
      valueGrosze: items.reduce((sum, i) => sum + i.valueGrosze, 0),
      items: items.sort(
        (a, b) =>
          b.valueGrosze - a.valueGrosze || b.stock - a.stock || a.name.localeCompare(b.name),
      ),
    };
  }

  async daySummary(
    m: MembershipContext,
    userId: string,
    locationId: string,
    date: string,
    withSteps = false,
  ): Promise<DayMoneyResponse> {
    return (await this.day(m, userId, locationId, date, withSteps)).summary;
  }

  /** What stays with the salon after VAT, commissions and purchase costs. Owners only. */
  async dayNet(
    m: MembershipContext,
    userId: string,
    locationId: string,
    date: string,
  ): Promise<DayNet> {
    const location = await this.access.readable(m, locationId);
    if (m.role !== 'owner') throw forbidden();
    return this.netOf(location, date, await this.day(m, userId, locationId, date));
  }

  private async netOf(
    { id: locationId, currency }: Location,
    date: string,
    day: Awaited<ReturnType<ReportsService['day']>>,
  ): Promise<DayNet> {
    const { lines, pays, monthTopUp, deliveryFees, tips, rules, period } = day;
    const payments = new Map(day.payments);
    const vouchers = await voucherMoney(this.prisma, locationId, period);
    const vouchersSold = [...vouchers.values()].reduce((sum, v) => sum + v.grosze, 0);
    // Couriers collect the delivery with the products; it is not revenue.
    if (deliveryFees) payments.set('other', (payments.get('other') ?? 0) - deliveryFees);
    return dayNet(
      {
        date,
        currency,
        tips,
        vouchersSold,
        deliveryFees,
        monthTopUp,
        payments,
        salesTax: day.summary.salesTaxGrosze,
      },
      rules,
      lines,
      pays,
    );
  }

  /** The day taken apart by specialist; the owner also gets the net of it. */
  async dayReport(
    m: MembershipContext,
    userId: string,
    locationId: string,
    date: string,
  ): Promise<DayReport> {
    const location = await this.access.readable(m, locationId);
    const own = m.role === 'staff';
    const day = await this.day(m, userId, locationId, date, true);
    const settles = staffSettles(location);
    const [open, shifts, net] = await Promise.all([
      this.openVisits(location, day.period, own ? userId : undefined),
      settles ? readShifts(this.prisma, location, date, own ? userId : undefined) : null,
      m.role === 'owner' ? this.netOf(location, date, day) : null,
    ]);
    const time = (at: Date) => instantToLocal(at.getTime(), location.timezone).time;
    return dayReport({
      ...day,
      currency: location.currency,
      settles,
      net,
      open,
      shifts: shifts?.day.staff.map((shift) => {
        const at = shift.settled ? shifts.settledAt.get(shift.id) : undefined;
        return { ...shift, settledAt: at ? time(at) : null };
      }),
      // Whose visit it was says nothing to a specialist who does not work with their colleagues' visits.
      hidden: (visitStaffUserId) =>
        own && visitStaffUserId !== userId && !worksWithAllVisits(m.permissions),
    });
  }

  /** Visits that took place and are not paid: in the counts and the lists, in no amount. */
  private async openVisits(
    location: Location,
    startAt: { gte: Date; lt: Date },
    userId?: string,
  ): Promise<OpenVisit[]> {
    const visits = await this.prisma.appointment.findMany({
      where: {
        locationId: location.id,
        status: 'completed',
        paidAt: null,
        paymentCorrections: { none: {} },
        startAt,
        ...(userId ? { staff: { userId } } : {}),
      },
      select: {
        id: true,
        startAt: true,
        staff: { select: { id: true, displayName: true } },
        service: { select: { name: true } },
        customerId: true,
        customer: { select: { name: true } },
        paymentNote: true,
        paidAt: true,
        priceGrosze: true,
        discountGrosze: true,
        reservedBonusGrosze: true,
        bonusServiceGrosze: true,
        bonusProductGrosze: true,
        serviceTaxGrosze: true,
        productTaxGrosze: true,
        serviceTaxRate: true,
        productTaxRate: true,
        productSales: {
          select: { name: true, quantity: true, unitPriceGrosze: true },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        },
      },
    });
    const taxes = await salesTaxHistory(this.prisma, location);
    return visits.map((visit) => {
      const { date, time } = instantToLocal(visit.startAt.getTime(), location.timezone);
      const products = visit.productSales.reduce(
        (sum, sale) => sum + sale.quantity * sale.unitPriceGrosze,
        0,
      );
      return {
        id: visit.id,
        at: visit.startAt.getTime(),
        time,
        staff: visit.staff,
        customerId: visit.customerId,
        customerName: visit.customer?.name ?? null,
        note: visit.paymentNote,
        items: [{ name: visit.service.name, quantity: 1 }, ...visit.productSales],
        amount:
          Math.max(0, visit.priceGrosze - visit.discountGrosze) +
          products +
          sumTax(visitTax(taxes, date, visit, products)),
      };
    });
  }

  private async day(
    m: MembershipContext,
    userId: string,
    locationId: string,
    date: string,
    withSteps = false,
  ) {
    const location = await this.access.readable(m, locationId);
    const own = m.role === 'staff';
    if (own && !m.permissions.viewOwnEarnings) throw forbidden();
    const specialist = {
      select: {
        id: true,
        userId: true,
        displayName: true,
        commissionPermille: true,
        productCommissionPermille: true,
      },
    };
    const period = {
      gte: new Date(zonedToInstant(date, 0, location.timezone)),
      lt: new Date(zonedToInstant(addDays(date, 1), 0, location.timezone)),
    };
    const history = await vatHistory(this.prisma, locationId);
    const rules = history(date);
    const bills = await this.prisma.appointment.findMany({
      where: {
        locationId,
        AND: paidOrCorrected,
        ...(own
          ? {
              OR: [
                { staff: { userId } },
                { productSales: { some: { saleStaff: { userId }, withoutStaff: false } } },
              ],
            }
          : {}),
        startAt: period,
      },
      select: {
        paymentCorrections: originalBill,
        id: true,
        startAt: true,
        staff: specialist,
        service: { select: { id: true, name: true } },
        priceGrosze: true,
        discountGrosze: true,
        paymentMethod: true,
        splitCashGrosze: true,
        checkoutMethod: true,
        bonusServiceGrosze: true,
        bonusProductGrosze: true,
        serviceTaxGrosze: true,
        productTaxGrosze: true,
        tipPaidOut: true,
        tipMethod: true,
        tipGrosze: true,
        customerId: true,
        customer: { select: { name: true } },
        paymentNote: true,
        productSales: {
          select: {
            id: true,
            name: true,
            unitCostGrosze: true,
            quantity: true,
            unitPriceGrosze: true,
            withoutStaff: true,
            saleStaff: specialist,
          },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        },
        voucherUses: { where: { undoneAt: null }, select: { amountGrosze: true, checkout: true } },
      },
      orderBy: [{ staff: { displayName: 'asc' } }, { startAt: 'asc' }, { id: 'asc' }],
    });
    const visits = bills.map(asPosted);
    const unpaidTips = new Map<string, number>();
    const staff = new Map<string, DaySummary['staff'][number]>();
    const payments = new Map<DaySummary['payments'][number]['method'], number>();
    type Person = (typeof visits)[number]['staff'];
    const permille = new Map<string, Person>();
    function rowFor(person: Person) {
      const row: DaySummary['staff'][number] = staff.get(person.id) ?? {
        id: person.id,
        name: person.displayName,
        services: [],
        productsQuantity: 0,
        productsGrosze: 0,
        tipsGrosze: 0,
        totalGrosze: 0,
        commissionPercent: permilleToPercent(person.commissionPermille),
        commissionGrosze: 0,
        productCommissionPercent: person.productCommissionPermille / 10,
        productCommissionGrosze: 0,
        payoutGrosze: 0,
      };
      staff.set(person.id, row);
      permille.set(person.id, person);
      return row;
    }
    let unassignedProductsGrosze = 0;
    const lines: DayLine[] = [];
    const moment = (at: Date) => ({
      at: at.getTime(),
      time: instantToLocal(at.getTime(), location.timezone).time,
    });
    for (const visit of visits) {
      const tender = visitTender(visit);
      const parts = visitParts(visit, tender);
      const productParts = spreadParts(
        parts.products,
        visit.productSales.map((sale) => sale.quantity * sale.unitPriceGrosze),
      );
      const from = {
        kind: 'visit',
        visitId: visit.id,
        staffId: visit.staff.id,
        note: visit.paymentNote,
        staffUserId: visit.staff.userId,
        customerId: visit.customerId,
        customerName: visit.customer?.name ?? null,
      } as const;
      // Sales earn commission independently of the service. Receipts and payment methods
      // still describe the actual visit bill, including voucher, split and bonus payments.
      for (const [index, sale] of visit.productSales.entries()) {
        const seller = creditedStaff(sale, visit.staff);
        const amount = sale.quantity * sale.unitPriceGrosze;
        if (!own || seller?.userId === userId) {
          lines.push({
            ...rules.product(amount),
            ...moment(visit.startAt),
            kind: 'product',
            id: sale.id,
            name: sale.name,
            quantity: sale.quantity,
            staff: seller,
            methods: amount ? parts.products.map((part) => part.method) : [],
            cost: sale.unitCostGrosze === null ? null : sale.quantity * sale.unitCostGrosze,
            tenders: productParts[index]!,
            from,
          });
        }
        if (!seller) {
          if (!own) unassignedProductsGrosze += amount;
        } else if (!own || seller.userId === userId) {
          const products = rowFor(seller);
          products.productsQuantity += sale.quantity;
          products.productsGrosze += amount;
        }
      }
      if (own && visit.staff.userId !== userId) continue;
      const row = rowFor(visit.staff);
      lines.push({
        ...rules.service(tender.service),
        ...moment(visit.startAt),
        kind: 'service',
        id: visit.id,
        name: visit.service.name,
        quantity: 1,
        staff: visit.staff,
        methods: parts.service.map((part) => part.method),
        cost: null,
        tenders: parts.service,
        from,
      });
      let service = row.services.find((item) => item.id === visit.service.id);
      if (!service) {
        service = { ...visit.service, quantity: 0, amountGrosze: 0 };
        row.services.push(service);
      }
      service.quantity++;
      service.amountGrosze += tender.service;
      row.tipsGrosze += visit.tipGrosze;
      if (!visit.tipPaidOut && visit.tipMethod !== 'cash')
        unpaidTips.set(row.id, (unpaidTips.get(row.id) ?? 0) + visit.tipGrosze);
      row.totalGrosze += tender.received;
      // Split cash covers the sales tax last, and the tax is in none of these sums.
      const cash = Math.min(visit.splitCashGrosze, tender.received);
      for (const [method, amount] of [
        [visit.paymentMethod ?? 'unknown', tender.received - cash],
        ['cash', cash],
        ['voucher', tender.voucher],
        ['bonus', tender.bonus],
      ] as const) {
        if (amount) payments.set(method, (payments.get(method) ?? 0) + amount);
      }
    }
    const changes = own ? [] : await corrections(this.prisma, locationId, period);
    for (const { bill, service, products, received, serviceParts, productParts } of changes) {
      const { staff, service: item } = bill.appointment;
      const row = rowFor(staff);
      row.totalGrosze += received;
      row.productsGrosze += products;
      const previous = row.services.find((s) => s.id === item.id);
      if (previous) previous.amountGrosze += service;
      else row.services.push({ ...item, quantity: 0, amountGrosze: service });
      for (const [kind, gross, tenders] of [
        ['service', service, serviceParts],
        ['product', products, productParts],
      ] as const) {
        if (!gross) continue;
        for (const { method, amount } of tenders)
          payments.set(method, (payments.get(method) ?? 0) + amount);
        lines.push({
          ...moment(bill.recordedAt),
          kind,
          gross,
          base: 0,
          quantity: 0,
          cost: null,
          id: bill.id + '-' + kind,
          name: item.name,
          staff,
          methods: tenders.map((t) => t.method),
          tenders,
          from: {
            kind: 'visit',
            correctionId: bill.id,
            visitId: bill.appointmentId,
            staffId: staff.id,
            staffUserId: staff.userId,
            customerId: null,
            customerName: null,
            note: m.role === 'owner' ? bill.actorName + ' · ' + bill.reason : null,
          },
        });
      }
    }
    // Counter sales were paid on the spot. The credited specialist brought that money; without one
    // it is the salon's.
    let counterGrosze = 0;
    const counter = await counterSales(
      this.prisma,
      locationId,
      period,
      own ? { lines: { some: { saleStaff: { userId } } } } : {},
    );
    for (const sale of counter.sales) {
      // To a specialist an owner may credit a sale to a client who is not theirs.
      const known = !own || sale.createdByUserId === userId || worksWithAllVisits(m.permissions);
      const customerName = known ? (sale.customer?.name ?? null) : null;
      for (const line of sale.lines) {
        const amount = line.quantity * line.unitPriceGrosze;
        lines.push({
          ...rules.product(amount),
          ...moment(sale.createdAt),
          kind: 'product',
          id: line.id,
          name: line.name,
          quantity: line.quantity,
          staff: line.saleStaff,
          methods: amount ? sale.methods : [],
          cost: line.unitCostGrosze === null ? null : line.quantity * line.unitCostGrosze,
          from: { kind: 'counter', customerName },
        });
        if (!line.saleStaff) {
          unassignedProductsGrosze += amount;
          counterGrosze += amount;
          continue;
        }
        const row = rowFor(line.saleStaff);
        row.productsQuantity += line.quantity;
        row.productsGrosze += amount;
        row.totalGrosze += amount;
      }
    }
    for (const [method, amount] of counter.byMethod) {
      if (amount) payments.set(method, (payments.get(method) ?? 0) + amount);
    }
    // Shop orders are the salon's: no specialist sees or earns them. Paid as the till counts them.
    let ordersGrosze = 0;
    let deliveryFees = 0;
    if (!own) {
      const orders = await deliveredOrders(this.prisma, locationId, period);
      unassignedProductsGrosze += orders.productsGrosze;
      ordersGrosze = orders.pickupsGrosze + orders.courierGrosze;
      deliveryFees = ordersGrosze - orders.productsGrosze;
      for (const order of orders.orders) {
        if (order.totalGrosze)
          payments.set(
            order.paymentMethod,
            (payments.get(order.paymentMethod) ?? 0) + order.totalGrosze,
          );
        for (const { id, name, quantity, unitPriceGrosze, sale } of order.items) {
          const cost = sale?.unitCostGrosze ?? null;
          lines.push({
            ...rules.product(quantity * unitPriceGrosze),
            ...moment(order.deliveredAt!),
            kind: 'product',
            id,
            name,
            quantity,
            staff: null,
            methods: unitPriceGrosze ? [order.paymentMethod] : [],
            cost: cost === null ? null : quantity * cost,
            from: { kind: order.pickupAt ? 'pickup' : 'courier' },
          });
        }
      }
    }
    // RP (08.12): the commission of the day's services after discounts (as in the report), the
    // payout with the tips, and what stays in the salon (services + products − commissions).
    const rateFor = await periodRates(
      this.prisma,
      locationId,
      [...staff.keys()],
      location.timezone,
      date,
      date,
      history,
    );
    const productRate = await productRateHistory(this.prisma, [...staff.keys()], date);
    const pays: DayPay[] = [];
    const stepped = new Set<string>();
    let monthTopUp = 0;
    const rows = [...staff.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((row) => {
        const of = (kind: DayLine['kind']) =>
          lines.filter(
            (line) => line.kind === kind && line.staff?.id === row.id && !isCorrection(line),
          );
        const services = of('service');
        const products = of('product');
        const rates = permille.get(row.id);
        const fixed = rates?.commissionPermille ?? null;
        const pay = rateFor.calculate(row.id, date.slice(0, 7), services);
        const commission = pay
          ? (pay.commission ?? 0)
          : (commissionGrosze(sumBase(services), fixed) ?? 0);
        const productPermille = productRate(
          row.id,
          date.slice(0, 7),
          rates?.productCommissionPermille ?? 0,
        );
        const productCommission = commissionGrosze(sumBase(products), productPermille) ?? 0;
        const share = (paid: Paid[], permille: number | null) =>
          paid.map(({ base }) => ({ weight: base * (permille ?? 0), permille }));
        if (rateFor.stepped(row.id, date.slice(0, 7))) stepped.add(row.id);
        const topUp = pay?.topUp ?? 0;
        monthTopUp += topUp;
        pays.push(
          {
            staffId: row.id,
            kind: 'service',
            commission: commission - topUp,
            shares: rateFor.shares(row.id, date.slice(0, 7), services) ?? share(services, fixed),
          },
          {
            staffId: row.id,
            kind: 'product',
            commission: productCommission,
            shares: share(products, productPermille),
          },
        );
        return {
          ...row,
          commissionPercent: permilleToPercent(pay ? pay.permille : fixed),
          ...(withSteps && pay?.topUp ? { monthTopUpGrosze: pay.topUp } : {}),
          commissionBase: payBase(services),
          commissionGrosze: commission,
          productCommissionPercent: productPermille / 10,
          productCommissionBase: payBase(products),
          productCommissionGrosze: productCommission,
          payoutGrosze: commission + productCommission + (unpaidTips.get(row.id) ?? 0),
        };
      });
    const ownerShare = rows.reduce(
      (sum, row) =>
        sum +
        row.services.reduce((s, item) => s + item.amountGrosze, 0) +
        row.productsGrosze -
        row.commissionGrosze -
        row.productCommissionGrosze,
      unassignedProductsGrosze,
    );
    const salesTax = own ? undefined : await salesTaxCollected(this.prisma, location, period);
    const summary: DayMoneyResponse = {
      date,
      scope: own ? 'own' : 'location',
      staff: rows,
      totalGrosze: rows.reduce((sum, row) => sum + row.totalGrosze, ordersGrosze + counterGrosze),
      ownerShareGrosze: own ? null : ownerShare,
      ...(!own ? { unassignedProductsGrosze } : {}),
      ...(salesTax ? { salesTaxGrosze: salesTax.totalGrosze } : {}),
      payments: [...payments].map(([method, amountGrosze]) => ({ method, amountGrosze })),
    };
    const tips = rows.reduce((sum, row) => sum + row.tipsGrosze, 0);
    return {
      summary,
      lines,
      pays,
      stepped,
      monthTopUp,
      deliveryFees,
      payments,
      tips,
      rules,
      period,
    };
  }

  private async scope(
    m: MembershipContext,
    userId: string,
    locationId: string,
    query: ReportQuery,
  ): Promise<{
    location: Location;
    staffIds: string[] | null;
    own: boolean;
    rangeStart: Date;
    rangeEnd: Date;
  }> {
    const location = await this.access.readable(m, locationId);
    // A "Specjalista Pro" with "Raporty" sees the whole salon, like a manager.
    const own = m.role === 'staff' && !m.permissions.viewReports;
    if (own && !m.permissions.viewOwnEarnings) {
      throw forbidden();
    }
    let staffIds: string[] | null = null;
    if (own) {
      const mine = await this.prisma.staffMember.findMany({
        where: { locationId, userId },
        select: { id: true },
      });
      staffIds = mine.map((s) => s.id);
    }
    return {
      location,
      staffIds,
      own,
      rangeStart: new Date(zonedToInstant(query.from, 0, location.timezone)),
      rangeEnd: new Date(zonedToInstant(addDays(query.to, 1), 0, location.timezone)),
    };
  }
}

/** Revenue for one hour of working time; null when there was no working time. */
function perHour(revenueGrosze: number, workMinutes: number): number | null {
  return workMinutes > 0 ? Math.round((revenueGrosze * 60) / workMinutes) : null;
}

/**
 * Task 299: "na godzinę pracy" — what paid visits brought for one hour of working time by the
 * schedule, for the salon and for each specialist (revenue of the period, as in "Specjaliści").
 */
type OccupancyBase = Omit<SalonReport['occupancy'], 'revenuePerHourGrosze' | 'staff'> & {
  staff: Omit<SalonReport['occupancy']['staff'][number], 'revenuePerHourGrosze'>[];
};

function revenuePerHour(
  occ: OccupancyBase,
  revenueGrosze: number,
  staff: Map<string, { revenueGrosze: number }>,
): SalonReport['occupancy'] {
  return {
    ...occ,
    revenuePerHourGrosze: perHour(revenueGrosze, occ.workMinutes),
    staff: occ.staff.map((s) => ({
      ...s,
      revenuePerHourGrosze: perHour(staff.get(s.id)?.revenueGrosze ?? 0, s.workMinutes),
    })),
  };
}
