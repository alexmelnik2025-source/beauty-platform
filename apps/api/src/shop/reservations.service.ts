import { checkoutOffer, checkoutCompany, sellerForCheckout } from './checkout-seller';
import { plusTax } from '../reports/sales-tax';
import {
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { safeError } from '../common/safe-error';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { ProductsService } from '../booking/products.service';
import { creditedStaff, saleStaffSelect, saleStaffView } from '../booking/sale-staff';
import { PublicBookingService } from '../booking/public-booking.service';
import { AppException, notFound } from '../common/app-exception';
import type { MembershipContext } from '../common/request-context';
import type { Appointment, Location, Prisma, ProductReservation } from '../generated/prisma/client';
import { AppointmentsService } from '../booking/appointments.service';
import { NotificationsService } from '../booking/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { BaseOrdersService } from './integrations/base-orders.service';
import { instantToLocal } from '../scheduling/time';
import { requirePurchaseMarket, salonHasClientShop } from './country-settings';
import { heldQuantities, LIVE_VISIT, putAside } from './put-aside';
import type {
  ClientReserveProductInput,
  ReserveProductInput,
  ShopOrdersQuery,
  ShopOrdersResponse,
  UsedProductsResponse,
  VisitProductsResponse,
  VisitReservationsResponse,
} from './shop.schemas';
import { expiresAt, orderAction, pickupReminderAt } from './order-deadline';
import { queueOrderMail, queueReminder } from './shipping-mail';
import { orderStatusUrl } from './order-link';
import { queueVisitPickups, type VisitPickupPayload } from './visit-pickup-notice';

export { holdingWhere } from './put-aside';

const PAGE_SIZE = 100;

const tooLate = (): AppException =>
  new AppException(
    HttpStatus.CONFLICT,
    'TOO_LATE_TO_CHANGE',
    'Products can be put aside or taken back only for a confirmed visit that has not started',
  );

const notAvailable = (left: number): AppException =>
  new AppException(HttpStatus.CONFLICT, 'OUT_OF_STOCK', `Only ${left} left to put aside`);

const noNextVisit = (): AppException =>
  new AppException(
    HttpStatus.CONFLICT,
    'NO_NEXT_VISIT',
    'The client has no next visit booked in this salon',
  );

const notReserved = (): AppException =>
  new AppException(
    HttpStatus.CONFLICT,
    'NOT_RESERVED',
    'This product is no longer waiting for the client',
  );

type ReservationRow = ProductReservation & {
  product: {
    variantPhotoId: string | null;
    catalogProduct: { photo: { id: string } | null } | null;
  } | null;
};

const reservationInclude = {
  product: {
    select: {
      variantPhotoId: true,
      catalogProduct: { select: { photo: { select: { id: true } } } },
    },
  },
} satisfies Prisma.ProductReservationInclude;

const attributionInclude = {
  appointment: { select: { staff: { select: saleStaffSelect } } },
  recommendedBy: { select: saleStaffSelect },
  sale: { select: { withoutStaff: true, saleStaff: { select: saleStaffSelect } } },
} satisfies Prisma.ProductReservationInclude;

function reservationStaff(
  r: Prisma.ProductReservationGetPayload<{ include: typeof attributionInclude }>,
  m: MembershipContext,
  userId: string,
) {
  const visitStaff = r.appointment.staff;
  const staff = r.sale
    ? creditedStaff(r.sale, visitStaff)
    : r.status === 'handed'
      ? null
      : (r.recommendedBy ?? visitStaff);
  return { saleId: r.saleId, ...saleStaffView(staff, m, userId) };
}

const toReservation = (r: ReservationRow) => ({
  id: r.id,
  productId: r.productId,
  name: r.name,
  quantity: r.quantity,
  unitPriceGrosze: r.unitPriceGrosze,
  totalGrosze: r.quantity * r.unitPriceGrosze,
  status: r.status,
  photoId: r.product?.variantPhotoId ?? r.product?.catalogProduct?.photo?.id ?? null,
  createdAt: r.createdAt.toISOString(),
});

/**
 * Task Q3 (part 4): "Odbiorę przy wizycie" — a product the client puts aside for a visit and
 * picks up and pays for at the salon (no online payment). The reservation keeps the name and the
 * price of that moment. While it waits on a live visit it is taken from what clients see as
 * available (`stock − reserved`); the stock itself changes only when the salon hands the product
 * over, which makes the usual sale at the visit (task 394) and marks the reservation `handed`.
 * A cancelled visit frees the pieces by itself (its reservations no longer count); the client may
 * take a product back until the visit starts.
 */
@Injectable()
export class ReservationsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReservationsService.name);
  private running = false;
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly prisma: PrismaService,
    private readonly booking: PublicBookingService,
    private readonly appointments: AppointmentsService,
    private readonly products: ProductsService,
    private readonly baseOrders: BaseOrdersService,
    private readonly notifications: NotificationsService,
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
    if (this.running) return;
    this.running = true;
    try {
      const expired = await this.expireOverdue();
      if (expired > 0) this.logger.log(`Expired ${expired} reservations and shop orders`);
    } catch (error) {
      this.logger.error('Product reservation expiry failed', safeError(error));
    } finally {
      this.running = false;
    }
  }

  /** Whether a client may still put a piece aside: the salon counts none, or has some left. */
  private static free(stockQuantity: number | null, held: number | undefined): boolean {
    return stockQuantity === null || stockQuantity - (held ?? 0) > 0;
  }

  /** Pieces waiting on live visits, by product — one query for many products at once. */
  async heldByProduct(productIds: string[]): Promise<Map<string, number>> {
    return heldQuantities(this.prisma, productIds);
  }

  // ── The client, by the visit link ───────────────────────

  async byToken(token: string): Promise<VisitProductsResponse> {
    const visit = await this.booking.appointmentByToken(token);
    return this.forClient(visit, visit.location);
  }

  async reserveByToken(token: string, input: ReserveProductInput): Promise<VisitProductsResponse> {
    const visit = await this.booking.appointmentByToken(token);
    await this.reserve(visit, visit.location, input);
    return this.forClient(visit, visit.location);
  }

  async cancelByToken(token: string, reservationId: string): Promise<VisitProductsResponse> {
    const visit = await this.booking.appointmentByToken(token);
    await this.cancelByClient(visit, reservationId);
    return this.forClient(visit, visit.location);
  }

  // ── Screen C: after the visit, "Odłóż na następną wizytę" ──

  async usedByToken(token: string): Promise<UsedProductsResponse> {
    const visit = await this.booking.appointmentByToken(token);
    return this.used(visit, visit.location);
  }

  async reserveForNextByToken(
    token: string,
    input: ReserveProductInput,
  ): Promise<UsedProductsResponse> {
    const visit = await this.booking.appointmentByToken(token);
    await this.reserveForNext(visit, visit.location, input);
    return this.used(visit, visit.location);
  }

  async forgetNextByToken(token: string, productId: string): Promise<UsedProductsResponse> {
    const visit = await this.booking.appointmentByToken(token);
    await this.forgetNext(visit, productId);
    return this.used(visit, visit.location);
  }

  /** Audit EJ fix: the client changed their mind before booking the next visit. */
  async forgetNext(visit: Appointment, productId: string): Promise<void> {
    const result = await this.prisma.nextVisitProduct.deleteMany({
      where: { appointmentId: visit.id, productId },
    });
    if (result.count !== 1) throw notFound('Product');
  }

  /**
   * The client's next visit in the same salon: confirmed and still ahead, the earliest one.
   * Visits are the client's by their salon card (`customerId`); without one there is none.
   */
  private async nextVisit(visit: Appointment) {
    if (!visit.customerId) return null;
    return this.prisma.appointment.findFirst({
      where: {
        locationId: visit.locationId,
        customerId: visit.customerId,
        status: 'confirmed',
        startAt: { gt: new Date() },
        id: { not: visit.id },
      },
      include: { staff: { select: { displayName: true } } },
      orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
    });
  }

  /**
   * Task Q3 (screen C): "{specialist} used on you:" — products marked as used by the specialist,
   * with the current price; and the client's next visit to put them aside for.
   */
  async used(
    visit: Appointment,
    location: Pick<Location, 'id' | 'currency' | 'timezone'>,
  ): Promise<UsedProductsResponse> {
    const rows =
      visit.status === 'completed' && (await salonHasClientShop(this.prisma, location.id))
        ? await this.prisma.product.findMany({
            where: { locationId: location.id, visitUses: { some: { appointmentId: visit.id } } },
            include: {
              sellerOffer: checkoutOffer,
              location: { select: { shopPaused: true, organization: checkoutCompany } },
              catalogProduct: {
                select: { brand: true, description: true, photo: { select: { id: true } } },
              },
            },
            orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }],
          })
        : [];
    const pickups = await this.prisma.productReservation.findMany({
      where: {
        appointmentId: visit.id,
        afterVisitPickup: true,
        status: { in: ['reserved', 'handed'] },
      },
      select: { productId: true, status: true },
      orderBy: { createdAt: 'asc' },
    });
    const pickupByProduct = new Map(pickups.map((r) => [r.productId, r.status]));
    const next = rows.length ? await this.nextVisit(visit) : null;
    const waiting = next
      ? await this.prisma.productReservation.findMany({
          where: { appointmentId: next.id, status: 'reserved' },
          select: { productId: true },
        })
      : [];
    // Without a next visit: what the client chose to put aside once it is booked (audit EJ fix).
    const chosen =
      rows.length && !next
        ? await this.prisma.nextVisitProduct.findMany({
            where: { appointmentId: visit.id },
            select: { productId: true },
          })
        : [];
    const waitingIds = new Set<string | null>([
      ...waiting.map((r) => r.productId),
      ...chosen.map((c) => c.productId),
    ]);
    const held = await this.heldByProduct(rows.map((p) => p.id));
    const products = rows.map((p) => ({
      checkoutSeller:
        p.active && p.inSalonShop
          ? sellerForCheckout(p.sellerOffer, p.location.organization)
          : undefined,
      ...(pickupByProduct.get(p.id) === 'reserved'
        ? { pickupStatus: 'reserved' as const }
        : pickupByProduct.get(p.id) === 'handed'
          ? { pickupStatus: 'handed' as const }
          : {}),
      id: p.id,
      name: p.name,
      brand: p.catalogProduct?.brand ?? null,
      ...(p.catalogProduct?.description ? { description: p.catalogProduct.description } : {}),
      priceGrosze: p.priceGrosze,
      photoId: p.variantPhotoId ?? p.catalogProduct?.photo?.id ?? null,
      available:
        !p.location.shopPaused &&
        p.active &&
        p.inSalonShop &&
        ReservationsService.free(p.stockQuantity, held.get(p.id)),
      reservedForNext: waitingIds.has(p.id),
    }));
    const local = next ? instantToLocal(next.startAt.getTime(), location.timezone) : null;
    return {
      currency: location.currency,
      products,
      nextVisit:
        next && local
          ? { date: local.date, time: local.time, staffName: next.staff.displayName }
          : null,
      rebook: { serviceId: visit.serviceId, staffId: visit.staffId },
    };
  }

  /** "Odłóż na następną wizytę": the same as putting it aside on the next visit itself. */
  async reserveForNext(
    visit: Appointment,
    location: Pick<Location, 'id'>,
    input: ReserveProductInput,
  ): Promise<void> {
    const used = await this.prisma.visitUsedProduct.findFirst({
      where: {
        appointmentId: visit.id,
        productId: input.productId,
        appointment: { status: 'completed' },
        product: { active: true, inSalonShop: true, location: { shopPaused: false } },
      },
      select: { productId: true },
    });
    if (!used) throw notFound('Product');
    const next = await this.nextVisit(visit);
    if (!next) {
      // Audit EJ fix (28.11.2026): no next visit yet — the choice is kept on this visit and
      // moves to the next one when it is booked, so it survives a reload of the page.
      if (!visit.customerId) throw noNextVisit();
      const shown = await this.prisma.product.findFirst({
        where: { id: input.productId, locationId: location.id, active: true, inSalonShop: true },
        select: { id: true },
      });
      if (!shown) throw notFound('Product');
      await this.prisma.nextVisitProduct.upsert({
        where: {
          appointmentId_productId: { appointmentId: visit.id, productId: input.productId },
        },
        create: { appointmentId: visit.id, productId: input.productId },
        update: {},
      });
      return;
    }
    // A second tap (or a retry) does not put a second piece aside.
    await this.reserveProduct(next, location, input, 'next', visit.staffId);
  }

  async pickupByToken(token: string, input: ReserveProductInput): Promise<UsedProductsResponse> {
    const visit = await this.booking.appointmentByToken(token);
    await this.orderPickup(visit, visit.location, input);
    return this.used(visit, visit.location);
  }

  async orderPickup(
    visit: Appointment,
    location: Pick<Location, 'id'>,
    input: ReserveProductInput,
  ): Promise<void> {
    await this.reserveProduct(visit, location, input, 'pickup');
  }

  /** The same for the client app ("Moje wizyty"); the caller checked the visit is theirs. */
  async forClient(
    visit: Appointment,
    location: Pick<Location, 'id' | 'currency' | 'onlineBookingEnabled' | 'country' | 'timezone'>,
  ): Promise<VisitProductsResponse> {
    const canChange = this.canChange(visit);
    const tax = visit.paidAt ? { products: false } : await plusTax(this.prisma, location);
    const offered = canChange && (await salonHasClientShop(this.prisma, location.id));
    const rows = await this.prisma.productReservation.findMany({
      where: { appointmentId: visit.id, status: { not: 'cancelled' } },
      include: reservationInclude,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const products = offered
      ? await this.prisma.product.findMany({
          where: { locationId: location.id, active: true, inSalonShop: true },
          include: {
            location: { select: { shopPaused: true } },
            catalogProduct: { select: { brand: true, photo: { select: { id: true } } } },
          },
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
        })
      : [];
    const held = await this.heldByProduct(products.map((p) => p.id));
    const available = products.map((p) => ({
      id: p.id,
      name: p.name,
      brand: p.catalogProduct?.brand ?? null,
      priceGrosze: p.priceGrosze,
      photoId: p.variantPhotoId ?? p.catalogProduct?.photo?.id ?? null,
      available:
        !p.location.shopPaused && ReservationsService.free(p.stockQuantity, held.get(p.id)),
    }));
    return {
      currency: location.currency,
      ...(tax.products ? { plusTax: true as const } : {}),
      canChange,
      reservations: rows.map(toReservation),
      totalGrosze: rows
        .filter((r) => r.status === 'reserved' || r.status === 'handed')
        .reduce((sum, r) => sum + r.quantity * r.unitPriceGrosze, 0),
      available,
    };
  }

  /** Until the visit starts, and only on a confirmed one. */
  private canChange(visit: Appointment): boolean {
    return visit.status === 'confirmed' && visit.startAt.getTime() > Date.now();
  }

  async reserve(
    visit: Appointment,
    location: Pick<Location, 'id'>,
    input: ClientReserveProductInput,
  ): Promise<ProductReservation> {
    return this.reserveProduct(visit, location, input, 'visit');
  }

  private async reserveProduct(
    visit: Appointment,
    location: Pick<Location, 'id'>,
    input: ClientReserveProductInput,
    mode: 'visit' | 'next' | 'pickup',
    recommendedById?: string,
  ): Promise<ProductReservation> {
    const reservation = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM appointment WHERE id = ${visit.id}::uuid FOR UPDATE`;
      const current = await tx.appointment.findUniqueOrThrow({ where: { id: visit.id } });
      if (mode === 'pickup') {
        if (
          current.status !== 'completed' ||
          !(await tx.visitUsedProduct.findUnique({
            where: {
              appointmentId_productId: { appointmentId: visit.id, productId: input.productId },
            },
          }))
        )
          throw notFound('Product');
      } else if (!this.canChange(current)) throw tooLate();
      await tx.$queryRaw`SELECT id FROM product WHERE id = ${input.productId}::uuid FOR UPDATE`;
      const fresh = await tx.product.findFirst({
        where: { id: input.productId, locationId: location.id, active: true, inSalonShop: true },
      });
      if (!fresh) throw notFound('Product');
      // Check under the visit lock so simultaneous taps keep one reservation.
      if (mode !== 'visit' || input.ifAbsent) {
        const existing = await tx.productReservation.findFirst({
          where: {
            appointmentId: visit.id,
            productId: fresh.id,
            afterVisitPickup: mode === 'pickup',
            status: { in: mode === 'pickup' ? ['reserved', 'handed'] : ['reserved'] },
          },
        });
        if (existing) return existing;
      }
      const market = await requirePurchaseMarket(tx, location.id);
      const result = await putAside(
        tx,
        { id: visit.id, locationId: location.id, customerId: visit.customerId },
        fresh.id,
        input.quantity,
        market,
        { afterVisitPickup: mode === 'pickup', recommendedById },
      );
      if (!result)
        throw new AppException(409, 'MARKET_UNAVAILABLE', 'Product market is unavailable');
      if ('left' in result) throw notAvailable(result.left);
      // A repeated pickup returns above, before the appointment alert is created.
      if (mode === 'visit' || mode === 'pickup') {
        await this.notifications.onClientProductAdded(
          tx,
          visit.id,
          result.reservation.name,
          input.quantity,
        );
      }
      return result.reservation;
    });
    this.baseOrders.soon(location.id);
    return reservation;
  }

  async cancelByClient(visit: Appointment, reservationId: string): Promise<void> {
    if (!this.canChange(visit)) throw tooLate();
    const result = await this.prisma.productReservation.updateMany({
      where: { id: reservationId, appointmentId: visit.id, status: 'reserved' },
      data: { status: 'cancelled' },
    });
    if (result.count !== 1) throw notFound('Reservation');
    this.baseOrders.soon(visit.locationId);
  }

  // ── The salon, in the visit card ────────────────────────

  async forVisit(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
  ): Promise<VisitReservationsResponse> {
    await this.appointments.visible(m, userId, locationId, appointmentId);
    const rows = await this.prisma.productReservation.findMany({
      where: { appointmentId, locationId },
      include: {
        ...attributionInclude,
        product: { select: { ...reservationInclude.product.select, active: true } },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return {
      reservations: rows.map((r) => ({
        ...toReservation(r),
        ...reservationStaff(r, m, userId),
        productActive: r.product?.active === true,
      })),
      toHandGrosze: rows
        .filter((r) => r.status === 'reserved')
        .reduce((sum, r) => sum + r.quantity * r.unitPriceGrosze, 0),
    };
  }

  /**
   * Fix 3 (28.11.2026): "Mój sklep" → "Zamówienia" — every product put aside or ordered for a
   * visit at the location, in one list, with the same rules as "Do wydania klientowi": the member
   * sees the rows of the visits they work with (a specialist who may not change others' visits —
   * their own), and hands over or cancels where they may change the visit. One query for the rows.
   */
  async forLocation(
    m: MembershipContext,
    userId: string,
    locationId: string,
    query: ShopOrdersQuery,
  ): Promise<ShopOrdersResponse> {
    const scope = await this.appointments.visitScope(m, userId, locationId);
    const location = await this.prisma.location.findUniqueOrThrow({
      where: { id: locationId },
      select: { currency: true, timezone: true },
    });
    const visits: Prisma.AppointmentWhereInput = scope.staffIds
      ? { staffId: { in: scope.staffIds } }
      : {};
    // Waiting = still holding pieces (a cancelled visit frees them by itself, see LIVE_VISIT).
    const openWhere: Prisma.ProductReservationWhereInput = {
      locationId,
      status: 'reserved',
      appointment: { ...LIVE_VISIT, ...visits },
    };
    const where: Prisma.ProductReservationWhereInput =
      query.status === 'open'
        ? openWhere
        : {
            locationId,
            status: { in: ['handed', 'cancelled', 'expired'] },
            updatedAt: { gte: new Date(Date.now() - 30 * 24 * 60 * 60_000) },
            appointment: { status: { not: 'expired' }, ...visits },
          };
    const contacts = m.permissions.viewClientContacts;
    const [rows, openCount] = await Promise.all([
      this.prisma.productReservation.findMany({
        where,
        include: {
          ...attributionInclude,
          product: { select: { ...reservationInclude.product.select, active: true } },
          appointment: {
            select: {
              startAt: true,
              status: true,
              staffId: true,
              staff: { select: saleStaffSelect },
              customer: { select: { name: true, phone: true } },
            },
          },
        },
        orderBy:
          query.status === 'open'
            ? [{ appointment: { startAt: 'asc' } }, { createdAt: 'asc' }, { id: 'asc' }]
            : [{ updatedAt: 'desc' }, { id: 'desc' }],
      }),
      this.prisma.productReservation.count({ where: openWhere }),
    ]);
    return {
      currency: location.currency,
      openCount,
      orders: rows.map((r) => {
        const visit = r.appointment;
        const local = instantToLocal(visit.startAt.getTime(), location.timezone);
        const waiting = r.status === 'reserved';
        const mayChange = scope.mayChange(visit.staffId);
        return {
          ...toReservation(r),
          ...reservationStaff(r, m, userId),
          appointmentId: r.appointmentId,
          visitStart: visit.startAt.toISOString(),
          visitDate: local.date,
          visitTime: local.time,
          visitStatus: visit.status,
          clientName: visit.customer?.name ?? null,
          clientPhone: contacts ? (visit.customer?.phone ?? null) : null,
          staffId: visit.staffId,
          staffName: visit.staff.displayName,
          afterVisitPickup: r.afterVisitPickup,
          updatedAt: r.updatedAt.toISOString(),
          // The rule of handOver → addSale: may change the visit, marked "came", product still on the list.
          canHandOver:
            waiting && mayChange && visit.status === 'completed' && r.product?.active === true,
          canCancel: waiting && mayChange,
        };
      }),
    };
  }

  /**
   * "Rozlicz wizytę i produkt": the product is handed to the client — the usual sale at the visit
   * (task 394: the visit must be marked "came", the pieces leave the stock, the sale keeps
   * the reserved unit price) and the reservation is marked `handed` with that sale.
   */
  async handOver(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
    reservationId: string,
    saleStaffId?: string | null,
  ): Promise<VisitReservationsResponse> {
    const reservation = await this.prisma.productReservation.findFirst({
      where: { id: reservationId, appointmentId, locationId },
    });
    if (!reservation || reservation.status !== 'reserved' || !reservation.productId) {
      // addSale checks visit access on the sale path. Check it here too before reporting state.
      await this.appointments.visible(m, userId, locationId, appointmentId);
      if (!reservation) throw notFound('Reservation');
      if (reservation.status !== 'reserved') throw notReserved();
      throw notFound('Product');
    }
    await this.products.addSale(
      m,
      userId,
      locationId,
      appointmentId,
      {
        productId: reservation.productId,
        quantity: reservation.quantity,
        saleStaffId,
      },
      reservationId,
    );
    this.baseOrders.soon(locationId);
    return this.forVisit(m, userId, locationId, appointmentId);
  }

  /** The salon takes a waiting product back (the client changed their mind at the visit). */
  async cancelBySalon(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
    reservationId: string,
  ): Promise<VisitReservationsResponse> {
    await this.appointments.changeable(m, userId, locationId, appointmentId);
    await this.prisma.$transaction(async (tx) => {
      const [row] = await tx.productReservation.updateManyAndReturn({
        where: { id: reservationId, appointmentId, locationId, status: 'reserved' },
        data: { status: 'cancelled' },
      });
      if (!row) throw notReserved();
      if (row.afterVisitPickup)
        await queueVisitPickups(tx, [{ reservationId: row.id, deadline: null }]);
    });
    this.baseOrders.soon(locationId);
    return this.forVisit(m, userId, locationId, appointmentId);
  }

  /** Advance by id even when an entire page is still waiting. */
  async expireOverdue(now = new Date()): Promise<number> {
    let count = 0;
    let after: string | undefined;
    for (;;) {
      const page = await this.prisma.productReservation.findMany({
        where: { id: { gt: after }, status: 'reserved', appointment: { startAt: { lt: now } } },
        orderBy: { id: 'asc' },
        take: PAGE_SIZE,
        select: {
          id: true,
          createdAt: true,
          afterVisitPickup: true,
          appointment: { select: { startAt: true, status: true } },
          location: { select: { shopReservationDays: true, timezone: true } },
        },
      });
      const overdue: string[] = [];
      const reminders: VisitPickupPayload[] = [];
      for (const r of page) {
        const start = r.afterVisitPickup ? r.createdAt : r.appointment.startAt;
        const deadline = expiresAt(start, r.location);
        if (r.appointment.status === 'no_show' || deadline <= now.getTime()) overdue.push(r.id);
        else if (r.afterVisitPickup && pickupReminderAt(start, r.location) <= now.getTime())
          reminders.push({ reservationId: r.id, deadline });
      }
      await queueVisitPickups(this.prisma, reminders);
      if (overdue.length) {
        count += await this.prisma.$transaction(async (tx) => {
          const expired = await tx.productReservation.updateManyAndReturn({
            where: { id: { in: overdue }, status: 'reserved' },
            data: { status: 'expired' },
            select: { id: true, afterVisitPickup: true },
          });
          await queueVisitPickups(
            tx,
            expired
              .filter((r) => r.afterVisitPickup)
              .map((r) => ({ reservationId: r.id, deadline: null })),
          );
          return expired.length;
        });
      }
      if (page.length < PAGE_SIZE) break;
      after = page.at(-1)!.id;
    }
    return count + (await this.processOrders(now));
  }

  private async processOrders(now: Date) {
    let count = 0;
    let after: string | undefined;
    for (;;) {
      const page = await this.prisma.shopOrder.findMany({
        where: {
          id: { gt: after },
          OR: [
            { pickupAt: { lte: now }, status: { in: ['new', 'accepted'] } },
            { pickupAt: null, status: 'new', createdAt: { lte: now } },
          ],
        },
        orderBy: { id: 'asc' },
        take: PAGE_SIZE,
        select: {
          id: true,
          status: true,
          pickupAt: true,
          createdAt: true,
          remindedFor: true,
          location: {
            select: {
              shopReservationDays: true,
              timezone: true,
              organizationId: true,
              defaultLocale: true,
              email: true,
              name: true,
            },
          },
        },
      });
      for (const order of page) {
        const { id, location, pickupAt, remindedFor } = order;
        const action = orderAction(order, location, now);
        if (!action) continue;
        count += await this.prisma.$transaction(async (tx) => {
          // A move, a sale, courier acceptance or another worker may have won since the scan.
          // Read the recipient from the claimed row so an erased address stays erased.
          const [changed] = await tx.shopOrder.updateManyAndReturn({
            where: {
              id,
              pickupAt,
              status: pickupAt ? { in: ['new', 'accepted'] } : 'new',
              ...(action.kind === 'cancel' ? {} : { remindedFor }),
            },
            data:
              action.kind === 'cancel'
                ? { status: 'cancelled', cancelledAt: now }
                : { remindedFor: action.claim },
          });
          if (!changed) return 0;
          const url = orderStatusUrl(this.config, id);
          if (action.kind === 'cancel') {
            await queueOrderMail(tx, changed, location, url);
            return 1;
          }
          await queueReminder(tx, changed, location, action.deadline, url);
          return 0;
        });
      }
      if (page.length < PAGE_SIZE) return count;
      after = page.at(-1)!.id;
    }
  }
}
