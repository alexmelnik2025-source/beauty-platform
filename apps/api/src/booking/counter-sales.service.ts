import { HttpStatus, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { AppException, forbidden, notFound } from '../common/app-exception';
import { AuditService } from '../common/audit.service';
import { IDEMPOTENCY_KEY } from '../common/idempotency.interceptor';
import { RateLimiterService } from '../common/rate-limiter.service';
import type { MembershipContext } from '../common/request-context';
import { serializable } from '../common/serializable';
import type { Location, Prisma } from '../generated/prisma/client';
import { LocationAccessService } from '../organizations/location-access.service';
import { PrismaService } from '../prisma/prisma.service';
import { counterSales } from '../reports/counter-sales';
import { ratePercent, salesTaxHistory, taxOf } from '../reports/sales-tax';
import { refuseUnseenTax } from '../reports/sales-tax-added';
import { deliveredOrders } from '../reports/shop-orders';
import { addDays, instantToLocal, localToday, zonedToInstant } from '../scheduling/time';
import {
  matchesMarket,
  requireMatchingMarket,
  requireSalonSaleMarket,
  salonSaleMarket,
} from '../shop/country-settings';
import { heldQuantities } from '../shop/put-aside';
import { limitStaffVoucherChecks } from '../vouchers/public-vouchers.controller';
import { voucherBalance } from '../vouchers/vouchers.service';
import { takeVoucher } from './checkout';
import type {
  CancelledCounterSale,
  CounterClients,
  CounterProducts,
  CounterSaleInput,
  CounterSaleResponse,
  DaySales,
} from './counter-sales.schemas';
import { CustomersService } from './customers.service';
import { ProductsService } from './products.service';
import { returnStock, takeStock } from './sale-stock';

const conflict = (code: string, message: string) =>
  new AppException(HttpStatus.CONFLICT, code, message);

const dayOf = (location: Location, date: string) => ({
  gte: new Date(zonedToInstant(date, 0, location.timezone)),
  lt: new Date(zonedToInstant(addDays(date, 1), 0, location.timezone)),
});

/**
 * Products sold over the counter, without an order: to somebody from the street, to a client of a
 * visit of today, or to another client of the salon.
 *
 * Who may: owners and managers choose who is credited. A specialist earns commission only from the
 * client of their own visit of today; everything else they record is the salon's sale.
 */
@Injectable()
export class CounterSalesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
    private readonly audit: AuditService,
    private readonly products: ProductsService,
    private readonly customers: CustomersService,
    private readonly limiter: RateLimiterService,
  ) {}

  /** Anyone who works at the location: an active specialist, reception, or who runs the shop. */
  private async seller(m: MembershipContext, userId: string, locationId: string) {
    const location = await this.access.readable(m, locationId);
    if (
      m.role === 'staff' &&
      !m.permissions.frontDesk &&
      !m.permissions.manageShop &&
      !(await this.prisma.staffMember.count({ where: { locationId, userId, active: true } }))
    )
      throw forbidden();
    return location;
  }

  /** What can be sold, without the purchase price, for the owner as well. */
  async list(m: MembershipContext, userId: string, locationId: string): Promise<CounterProducts> {
    const location = await this.seller(m, userId, locationId);
    const [market, found] = await Promise.all([
      salonSaleMarket(this.prisma, locationId),
      this.prisma.product.findMany({
        where: { locationId, status: 'active', active: true },
        select: {
          id: true,
          name: true,
          priceGrosze: true,
          stockQuantity: true,
          barcode: true,
          catalogProductId: true,
          country: true,
          currency: true,
        },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      }),
    ]);
    const rows = market ? found.filter((p) => matchesMarket(p, market)) : [];
    const held = await heldQuantities(
      this.prisma,
      rows.map((p) => p.id),
    );
    const rate = await productRate(this.prisma, location);
    return {
      ...(rate === null ? {} : { salesTaxPercent: ratePercent(rate) }),
      products: rows.map((p) => ({
        id: p.id,
        name: p.name,
        priceGrosze: p.priceGrosze,
        available: free(p, held),
        barcode: p.barcode,
        catalogProductId: p.catalogProductId,
      })),
    };
  }

  private visitsOfToday(
    m: MembershipContext,
    userId: string,
    location: Location,
  ): Prisma.AppointmentWhereInput {
    return {
      locationId: location.id,
      startAt: dayOf(location, localToday(Date.now(), location.timezone)),
      status: { in: ['confirmed', 'completed'] },
      customer: { anonymizedAt: null },
      ...(m.role === 'staff' ? { staff: { userId, active: true } } : {}),
    };
  }

  /** "Your clients today": names and services only, no contacts. */
  async clients(m: MembershipContext, userId: string, locationId: string): Promise<CounterClients> {
    const location = await this.seller(m, userId, locationId);
    const visits = await this.prisma.appointment.findMany({
      where: this.visitsOfToday(m, userId, location),
      select: {
        id: true,
        startAt: true,
        status: true,
        paidAt: true,
        checkoutMethod: true,
        customer: { select: { id: true, name: true } },
        service: { select: { name: true } },
        staff: { select: { displayName: true, userId: true } },
      },
      orderBy: [{ startAt: 'desc' }, { id: 'asc' }],
    });
    const mayChange = m.role !== 'staff' || m.permissions.changeOwnAppointments;
    return {
      visits: visits.map((v) => ({
        appointmentId: v.id,
        customerId: v.customer!.id,
        name: v.customer!.name,
        start: v.startAt.toISOString(),
        serviceName: v.service.name,
        staffName: v.staff.displayName,
        onBill: mayChange && v.status === 'completed' && !v.paidAt && !v.checkoutMethod,
      })),
    };
  }

  async balance(m: MembershipContext, userId: string, locationId: string, code: string) {
    const location = await this.seller(m, userId, locationId);
    limitStaffVoucherChecks(this.limiter, userId);
    return voucherBalance(this.prisma, location, code);
  }

  async sell(
    m: MembershipContext,
    userId: string,
    locationId: string,
    input: CounterSaleInput,
    key: string | undefined,
  ): Promise<CounterSaleResponse> {
    const location = await this.seller(m, userId, locationId);
    if (!key || !IDEMPOTENCY_KEY.test(key))
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'Idempotency-Key must be 8–100 letters, digits, - or _',
      );
    if (m.role === 'staff' && input.saleStaffId !== undefined) throw forbidden();
    if (input.customerId) {
      if (m.role === 'staff' && !m.permissions.frontDesk) throw forbidden();
      await this.customers.requireListed(m, input.customerId);
    }
    let counted = false;
    const scope = `counter-sale:${location.id}:${userId}`;
    const requestHash = createHash('sha256').update(JSON.stringify(input)).digest('hex');
    return serializable(this.prisma, async (tx) => {
      // The key is committed with the sale: a lost response can never sell twice.
      const previous = await tx.idempotencyKey.findUnique({ where: { scope_key: { scope, key } } });
      if (previous && previous.expiresAt.getTime() > Date.now()) {
        if (previous.requestHash !== requestHash)
          throw new AppException(
            HttpStatus.UNPROCESSABLE_ENTITY,
            'IDEMPOTENCY_KEY_REUSED',
            'This Idempotency-Key was used for a different request',
          );
        return previous.responseBody as unknown as CounterSaleResponse;
      }
      // A direct payment is a code check too. Replays and transaction retries are not new guesses.
      if (input.paymentMethod === 'voucher' && !counted) {
        limitStaffVoucherChecks(this.limiter, userId);
        counted = true;
      }
      if (previous) await tx.idempotencyKey.deleteMany({ where: { id: previous.id } });
      const sold = await this.write(tx, m, userId, location, input);
      await tx.idempotencyKey.create({
        data: {
          scope,
          key,
          requestHash,
          completed: true,
          responseStatus: HttpStatus.CREATED,
          responseBody: sold,
          expiresAt: new Date(Date.now() + 24 * 60 * 60_000),
        },
      });
      return sold;
    });
  }

  private async write(
    tx: Prisma.TransactionClient,
    m: MembershipContext,
    userId: string,
    location: Location,
    input: CounterSaleInput,
  ): Promise<CounterSaleResponse> {
    const locationId = location.id;
    const visit = input.appointmentId
      ? await tx.appointment.findFirst({
          where: { id: input.appointmentId, ...this.visitsOfToday(m, userId, location) },
          select: { id: true, customerId: true, staffId: true, paidAt: true },
        })
      : null;
    if (input.appointmentId && !visit) throw notFound('Appointment');
    if (input.paymentMethod === null) {
      await this.products.saleVisit(m, userId, locationId, visit!.id);
      // Lock the bill before the products, like every other sale at a visit.
      const [bill] = await tx.$queryRaw<{ open: boolean }[]>`
        SELECT paid_at IS NULL AND checkout_method IS NULL AS open FROM appointment
        WHERE id = ${visit!.id}::uuid FOR UPDATE`;
      if (!bill?.open) throw conflict('VISIT_ALREADY_PAID', 'The visit was paid in the meantime');
    }

    const wanted = [...input.items].sort((a, b) => (a.productId < b.productId ? -1 : 1));
    const ids = wanted.map((item) => item.productId);
    await tx.$queryRaw`SELECT id FROM product
      WHERE id = ANY(${ids}::uuid[]) AND location_id = ${locationId}::uuid
      ORDER BY id FOR UPDATE`;
    const [found, market, held] = await Promise.all([
      tx.product.findMany({ where: { id: { in: ids }, locationId, status: 'active' } }),
      requireSalonSaleMarket(tx, locationId),
      heldQuantities(tx, ids),
    ]);
    const products = new Map(found.map((p) => [p.id, p]));
    if (products.size !== ids.length) throw notFound('Product');
    for (const item of wanted) {
      const product = products.get(item.productId)!;
      requireMatchingMarket(product, market);
      if (!product.active) throw conflict('STOCK_CHANGED', `${product.name} is no longer sold`);
      if (product.priceGrosze !== item.unitPriceGrosze)
        throw conflict('PRICE_CHANGED', `The price of ${product.name} changed`);
      const available = free(product, held);
      if (available !== item.available || (available !== null && available < item.quantity))
        throw conflict('STOCK_CHANGED', `The stock of ${product.name} changed`);
    }

    let sellerId = m.role === 'staff' ? (visit?.staffId ?? null) : (input.saleStaffId ?? null);
    if (input.paymentMethod === null) sellerId = visit!.staffId;
    const seller = sellerId
      ? await tx.staffMember.findFirst({
          where: {
            id: sellerId,
            locationId,
            ...(input.paymentMethod === null ? {} : { active: true }),
          },
          select: { displayName: true },
        })
      : null;
    if (sellerId && !seller) throw notFound('Staff member');

    const saleIds = new Map<string, string>();
    let id: string | null = null;
    let taxGrosze = 0;
    if (input.paymentMethod === null) {
      for (const { productId, quantity } of wanted)
        saleIds.set(
          productId,
          await this.products.sellAtVisit(tx, m, userId, locationId, visit!.id, {
            productId,
            quantity,
          }),
        );
    } else {
      const createdAt = new Date();
      const soldGrosze = wanted.reduce(
        (sum, item) => sum + item.quantity * products.get(item.productId)!.priceGrosze,
        0,
      );
      const rate = await productRate(tx, location);
      taxGrosze = taxOf(soldGrosze, rate ?? 0);
      await refuseUnseenTax(tx, userId, taxGrosze, input.totalGrosze);
      // The sum on the screen: the owner may have changed the tax in the meantime.
      if (input.totalGrosze !== undefined && input.totalGrosze !== soldGrosze + taxGrosze)
        throw conflict('PRICE_CHANGED', 'The sum to pay changed');
      const sale = await tx.counterSale.create({
        data: {
          locationId,
          paymentMethod:
            input.paymentMethod === 'voucher' ? (input.restMethod ?? 'other') : input.paymentMethod,
          customerId: visit?.customerId ?? input.customerId ?? null,
          createdByUserId: userId,
          createdAt,
          productTaxGrosze: taxGrosze,
          productTaxRate: rate,
        },
      });
      id = sale.id;
      for (const { productId, quantity } of wanted) {
        const product = products.get(productId)!;
        const stockTaken = await takeStock(tx, product, quantity, userId);
        const line = await tx.productSale.create({
          data: {
            locationId,
            counterSaleId: id,
            saleStaffId: sellerId,
            withoutStaff: sellerId === null,
            productId,
            name: product.name,
            quantity,
            country: product.country,
            currency: product.currency,
            marketSource: 'product',
            unitPriceGrosze: product.priceGrosze,
            unitCostGrosze: product.purchasePriceGrosze,
            stockTaken,
            createdByUserId: userId,
            createdAt,
          },
        });
        saleIds.set(productId, line.id);
      }
    }
    const lines = input.items.map(({ productId, quantity, available }) => ({
      saleId: saleIds.get(productId)!,
      productId,
      name: products.get(productId)!.name,
      quantity,
      totalGrosze: quantity * products.get(productId)!.priceGrosze,
      remaining: available === null ? null : available - quantity,
    }));
    const totalGrosze = lines.reduce((sum, line) => sum + line.totalGrosze, taxGrosze);
    const salesTax = taxGrosze ? { salesTaxGrosze: taxGrosze } : {};
    const split =
      input.paymentMethod === 'voucher'
        ? {
            voucherGrosze: input.voucherGrosze,
            ...(input.restMethod ? { restMethod: input.restMethod } : {}),
          }
        : {};
    if (id && input.paymentMethod === 'voucher')
      await takeVoucher(
        tx,
        location,
        { counterSaleId: id },
        { ...input, tipGrosze: 0 },
        totalGrosze,
        userId,
      );
    if (id)
      await this.record(tx, m, userId, 'counter_sale.created', id, {
        totalGrosze,
        ...salesTax,
        paymentMethod: input.paymentMethod,
        ...split,
        saleStaffId: sellerId,
      });
    return {
      id,
      appointmentId: id ? null : visit!.id,
      totalGrosze,
      ...salesTax,
      paymentMethod: input.paymentMethod,
      ...split,
      sellerName: seller?.displayName ?? null,
      lines,
    };
  }

  /**
   * Takes the whole sale back: the money and the pieces it took. Repeating it changes nothing.
   * A day whose till was counted after the sale stays as it was counted.
   */
  async cancel(
    m: MembershipContext,
    userId: string,
    locationId: string,
    saleId: string,
  ): Promise<CancelledCounterSale> {
    const location = await this.seller(m, userId, locationId);
    const cancelledAt = await serializable(this.prisma, async (tx) => {
      const where = {
        id: saleId,
        locationId,
        ...(m.role === 'staff' ? { createdByUserId: userId } : {}),
      };
      if (!(await tx.counterSale.count({ where }))) throw notFound('Sale');
      await tx.$queryRaw`SELECT id FROM counter_sale WHERE id = ${saleId}::uuid FOR UPDATE`;
      const sale = await tx.counterSale.findUniqueOrThrow({
        where: { id: saleId },
        include: { voucherUse: true, lines: { orderBy: { productId: 'asc' } } },
      });
      if (sale.cancelledAt) return sale.cancelledAt;
      const date = instantToLocal(sale.createdAt.getTime(), location.timezone).date;
      const close = await tx.tillClose.findUnique({
        where: { locationId_date: { locationId, date: new Date(date) } },
        select: { closedAt: true },
      });
      if (close && close.closedAt >= sale.createdAt)
        throw conflict('DAY_CLOSED', 'The till of that day is already closed');
      // As in sell, lock products before the voucher.
      const ids = sale.lines.flatMap((line) => line.productId ?? []);
      if (ids.length)
        await tx.$queryRaw`SELECT id FROM product WHERE id = ANY(${ids}::uuid[]) ORDER BY id FOR UPDATE`;
      const at = new Date();
      if (sale.voucherUse) {
        const { id, voucherId, amountGrosze } = sale.voucherUse;
        const restored = await tx.giftVoucher.updateMany({
          where: { id: voucherId, locationId, cancelledAt: null },
          data: { balanceGrosze: { increment: amountGrosze } },
        });
        if (!restored.count) throw conflict('VOUCHER_CANCELLED', 'The voucher was cancelled');
        await tx.giftVoucherUse.update({
          where: { id },
          data: { undoneAt: at, undoneByUserId: userId },
        });
      }
      await tx.productSale.deleteMany({ where: { counterSaleId: saleId } });
      for (const line of sale.lines) await returnStock(tx, line, userId);
      await tx.counterSale.update({
        where: { id: saleId },
        data: { cancelledAt: at, cancelledByUserId: userId, productTaxGrosze: 0 },
      });
      // The products leave with the sale, so the log keeps what was cancelled.
      await this.record(tx, m, userId, 'counter_sale.cancelled', saleId, {
        totalGrosze: sale.lines.reduce(
          (sum, l) => sum + l.quantity * l.unitPriceGrosze,
          sale.productTaxGrosze,
        ),
        ...(sale.productTaxGrosze ? { salesTaxGrosze: sale.productTaxGrosze } : {}),
        paymentMethod: sale.paymentMethod,
        ...(sale.voucherUse ? { voucherGrosze: sale.voucherUse.amountGrosze } : {}),
        items: sale.lines.map((l) => ({ name: l.name, quantity: l.quantity })),
      });
      return at;
    });
    return { id: saleId, cancelledAt: cancelledAt.toISOString() };
  }

  /** Product sales of a day without a visit. A specialist gets only what they recorded. */
  async day(
    m: MembershipContext,
    userId: string,
    locationId: string,
    date: string,
  ): Promise<DaySales> {
    const location = await this.seller(m, userId, locationId);
    const period = dayOf(location, date);
    const own = m.role === 'staff';
    const [{ sales }, orders] = await Promise.all([
      counterSales(this.prisma, locationId, period, own ? { createdByUserId: userId } : {}),
      own ? null : deliveredOrders(this.prisma, locationId, period),
    ]);
    const users = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(sales.map((s) => s.createdByUserId))] } },
      select: { id: true, name: true },
    });
    const names = new Map(users.map((u) => [u.id, u.name]));
    const items = (lines: { name: string; quantity: number; unitPriceGrosze: number }[]) =>
      lines.map(({ name, quantity, unitPriceGrosze }) => ({
        name,
        quantity,
        amountGrosze: quantity * unitPriceGrosze,
      }));
    const rows: (DaySales['sales'][number] & { ms: number })[] = [
      ...sales.map((s) => ({
        id: s.id,
        kind: 'counter' as const,
        ms: s.createdAt.getTime(),
        items: items(s.lines),
        totalGrosze: s.totalGrosze + s.productTaxGrosze,
        ...(s.productTaxGrosze ? { salesTaxGrosze: s.productTaxGrosze } : {}),
        paymentMethod:
          s.voucherGrosze && s.voucherGrosze === s.totalGrosze + s.productTaxGrosze
            ? ('voucher' as const)
            : s.paymentMethod,
        ...(s.voucherGrosze ? { voucherGrosze: s.voucherGrosze } : {}),
        sellerName: s.lines[0]?.saleStaff?.displayName ?? null,
        recordedByName: names.get(s.createdByUserId) ?? null,
      })),
      ...(orders?.orders ?? []).map((o) => ({
        id: o.id,
        kind: 'order' as const,
        ms: o.deliveredAt!.getTime(),
        items: items(o.items),
        totalGrosze: o.totalGrosze + o.productTaxGrosze,
        ...(o.productTaxGrosze ? { salesTaxGrosze: o.productTaxGrosze } : {}),
        paymentMethod: o.paymentMethod,
        sellerName: null,
        recordedByName: null,
      })),
    ].map((row) => ({
      ...row,
      at: new Date(row.ms).toISOString(),
      time: instantToLocal(row.ms, location.timezone).time,
    }));
    rows.sort((a, b) => b.ms - a.ms);
    const salesTaxGrosze = rows.reduce((sum, row) => sum + (row.salesTaxGrosze ?? 0), 0);
    return {
      date,
      currency: location.currency,
      totalGrosze: rows.reduce((sum, row) => sum + row.totalGrosze, 0),
      ...(salesTaxGrosze ? { salesTaxGrosze } : {}),
      sales: rows.map(({ ms: _, ...row }) => row),
    };
  }

  private record(
    tx: Prisma.TransactionClient,
    m: MembershipContext,
    userId: string,
    action: string,
    entityId: string,
    metadata: Prisma.InputJsonObject,
  ) {
    return this.audit.record(
      {
        organizationId: m.organizationId,
        actorUserId: userId,
        action,
        entityType: 'counter_sale',
        entityId,
        metadata,
      },
      tx,
    );
  }
}

/** Today's sales tax on products, in thousandths of a percent; null outside the USA. */
async function productRate(db: Prisma.TransactionClient, location: Location) {
  const history = await salesTaxHistory(db, location);
  return history && history(localToday(Date.now(), location.timezone)).productTaxRate;
}

/** The pieces that can be sold now; null when the product does not count them. */
function free(p: { id: string; stockQuantity: number | null }, held: Map<string, number>) {
  return p.stockQuantity === null ? null : Math.max(0, p.stockQuantity - (held.get(p.id) ?? 0));
}
