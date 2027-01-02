import { retryDeadlock } from '../common/serializable';
import {
  GUARD_LOOKBACK_DAYS,
  sameDayMoveNotice,
} from '../cancellation-guard/cancellation-guard.service';
import { linkedBusy } from '../scheduling/linked-calendar';
import { recordCorrection } from './payment-correction';
import { recheckMovedPromo, promoSnapshotFields } from './visit-promo';
import {
  checkout,
  checkoutLines,
  extraServices,
  returnExcess,
  taxForBill,
  undoCheckout,
} from './checkout';
import { completionCutoffs } from './auto-complete.service';
import { toWishes } from './visit-wishes';
import { HttpStatus, Injectable } from '@nestjs/common';
import { BookingBansService } from '../cancellation-guard/booking-bans.service';
import { AppException, forbidden, notFound } from '../common/app-exception';
import type { MembershipContext } from '../common/request-context';
import type {
  Appointment,
  AppointmentEvent,
  Customer,
  Location,
  LoyaltyCoupon,
  Prisma,
  Service,
} from '../generated/prisma/client';
import { LoyaltyLedger } from '../loyalty/loyalty-ledger';
import type {
  ApplyVisitCouponInput,
  RemoveVisitCouponInput,
  SetPaidInput,
  SetPaymentNoteInput,
  SetTipInput,
} from '../loyalty/loyalty.schemas';
import {
  visitCouponFields,
  visitNotChangeable,
  VisitCoupons,
  type CouponVisit,
} from '../loyalty/visit-coupons';
import { LocationAccessService } from '../organizations/location-access.service';
import { worksWithAllVisits } from '../organizations/permissions';
import { PrismaService } from '../prisma/prisma.service';
import {
  addsSalesTax,
  NO_TAX,
  salesTaxHistory,
  sumTax,
  taxFields,
  visitTax,
} from '../reports/sales-tax';
import { refuseUnseenTax } from '../reports/sales-tax-added';
import { finishMarkedShift } from '../reports/settlement';
import { refundVisitVouchers } from '../vouchers/voucher-refund';
import { shiftReminder } from '../reports/shift-reminders';
import { AvailabilityService } from '../scheduling/availability.service';
import { addDays, instantToLocal, localToday, zonedToInstant } from '../scheduling/time';
import {
  AppointmentWriter,
  anyBlocked,
  lockStaff,
  newlyTaken,
  slotTaken,
  timesFor,
  versionConflict,
  type Times,
} from './appointment-writer';
import type {
  ApproveInput,
  CancelInput,
  CreateAppointmentInput,
  ListAppointmentsQuery,
  RescheduleInput,
  SetStatusInput,
  VisitPriceQuery,
  SetVisitNoteInput,
} from './booking.schemas';
import type {
  AppointmentDetailResponse,
  AppointmentResponse,
  LastVisitResponse,
  VisitCouponsResponse,
  VisitPriceQuote,
} from './booking.responses';
import { HappyHoursService } from '../scheduling/happy-hours';
import { OutboxService } from './outbox.service';

export type {
  AppointmentDetailResponse,
  AppointmentResponse,
  VisitCouponsResponse,
} from './booking.responses';
import { BUSY_STATUSES } from '../scheduling/slots';
import { offerFor } from '../scheduling/staff-prices';
import { moveChosenToVisit } from '../shop/put-aside';
import { inWindow } from '../waitlist/waitlist-rules';
import { visibleCustomers } from './customer-visibility';
import { birthdayWindow, customerAnonymized, lockCustomerPhone, rhythm } from './customers.service';

export function mayReadColleagueHistory(m: MembershipContext): boolean {
  return m.permissions.viewClientHistory && m.permissions.viewClientNotes;
}

type Loaded = Appointment & {
  location: Location;
  staff: { id: string; displayName: string; userId: string | null };
  service: { id: string; name: string };
  customer: Customer | null;
  productReservations: {
    id: string;
    productId: string | null;
    name: string;
    quantity: number;
    afterVisitPickup: boolean;
  }[];
};

const include = {
  selectedDrink: { select: { photo: { select: { id: true } } } },
  location: true,
  staff: { select: { id: true, displayName: true, userId: true } },
  service: { select: { id: true, name: true } },
  customer: true,
  // "Dodaj produkt do wizyty": what waits for the client, shown on the visit in the calendar.
  productReservations: {
    where: { status: 'reserved' },
    select: { id: true, productId: true, name: true, quantity: true, afterVisitPickup: true },
    orderBy: { createdAt: 'asc' },
  },
} as const;

const outsideHours = (): AppException =>
  new AppException(
    HttpStatus.CONFLICT,
    'OUTSIDE_WORKING_HOURS',
    'This time is outside working hours or during time off. Send allowOutsideHours=true to book anyway',
  );

/** Owner decision 08.12.2026: 12 hours after a visit's start only the owner may still cancel it. */
export const STAFF_CANCEL_LIMIT_MS = 12 * 60 * 60_000;

function assertCorrection(m: MembershipContext, a: Appointment) {
  if (m.role !== 'staff') return;
  const cutoff = completionCutoffs(new Date());
  if (
    a.autoCompletedAt ||
    (a.status === 'confirmed' && a.endAt <= cutoff.endAt.lte && a.createdAt <= cutoff.createdAt.lte)
  )
    throw forbidden();
}

function assertMayCancelLate(m: MembershipContext, startAt: Date): void {
  if (m.role === 'owner' || Date.now() < startAt.getTime() + STAFF_CANCEL_LIMIT_MS) return;
  throw new AppException(
    HttpStatus.FORBIDDEN,
    'CANCEL_TOO_LATE',
    'Minęło 12 godzin od początku wizyty — odwołać ją może już tylko właściciel.',
  );
}

/**
 * Appointments as the salon sees them. Owners and managers: every appointment of
 * their locations. Staff (masters): their own appointments, plus what their
 * permissions add (see organizations/permissions.ts).
 */
@Injectable()
export class AppointmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
    private readonly availability: AvailabilityService,
    private readonly writer: AppointmentWriter,
    private readonly outbox: OutboxService,
    private readonly ledger: LoyaltyLedger,
    private readonly visitCoupons: VisitCoupons,
    private readonly happyHours: HappyHoursService,
    private readonly bans: BookingBansService,
  ) {}

  async list(
    m: MembershipContext,
    userId: string,
    locationId: string,
    query: ListAppointmentsQuery,
  ): Promise<AppointmentResponse[]> {
    const location = await this.access.readable(m, locationId);
    if (await shiftReminder(this.prisma, location, m, userId)) throw forbidden();
    return this.visibleVisits(m, userId, location, query);
  }

  async calendarVisits(
    m: MembershipContext,
    userId: string,
    location: Location,
    query: ListAppointmentsQuery,
  ) {
    const now = Date.now();
    const reminder = await shiftReminder(this.prisma, location, m, userId, true, now);
    if (!reminder?.locked)
      return { reminder, appointments: await this.visibleVisits(m, userId, location, query) };
    // Never serialize the full appointment (including service, price or contact) into a locked calendar.
    const today = localToday(now, location.timezone);
    const visits = await this.prisma.appointment.findMany({
      where: {
        locationId: location.id,
        staff: { userId },
        status: { in: ['confirmed', 'completed'] },
        startAt: {
          gte: new Date(zonedToInstant(today, 0, location.timezone)),
          lt: new Date(zonedToInstant(addDays(today, 1), 0, location.timezone)),
        },
      },
      select: { startAt: true, customer: { select: { name: true } } },
      orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
    });
    const schedule = visits.map((v) => ({
      time: instantToLocal(+v.startAt, location.timezone).time,
      customer: v.customer?.name ?? '',
    }));
    return { appointments: [], reminder: { ...reminder, today, schedule } };
  }

  private async visibleVisits(
    m: MembershipContext,
    userId: string,
    location: Location,
    query: ListAppointmentsQuery,
  ) {
    const locationId = location.id;
    const ownStaffIds = await this.visibleStaffIds(m, userId, locationId);
    const lookedAt = m.permissions.manageAllAppointments
      ? null
      : await this.ownStaffIds(m, userId, locationId);
    const from = zonedToInstant(query.from, 0, location.timezone);
    const to = zonedToInstant(addDays(query.to, 1), 0, location.timezone);
    const rows = await this.prisma.appointment.findMany({
      where: {
        locationId,
        startAt: { gte: new Date(from), lt: new Date(to) },
        OR: [
          { status: { in: ['confirmed', 'completed', 'no_show', 'cancelled'] } },
          { status: 'held', holdExpiresAt: { gt: new Date() } },
        ],
        staffId: { equals: query.staffId, in: ownStaffIds ?? undefined },
        // A colleague's cancelled visit is no longer part of the calendar.
        ...(lookedAt ? { NOT: { status: 'cancelled', staffId: { notIn: lookedAt } } } : {}),
      },
      include,
      orderBy: [{ startAt: 'asc' }, { staffId: 'asc' }],
    });
    const firsts = await this.firstCompleted(rows);
    const coupons = await this.visitCoupons.usedOn(this.prisma, rows);
    const rights = await this.visitRights(m, userId, locationId);
    return rows.map((row) => this.toResponse(row, m, firsts, coupons, rights));
  }

  async get(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
  ): Promise<AppointmentDetailResponse> {
    const appointment = await this.findVisible(m, userId, locationId, appointmentId);
    const events = await this.prisma.appointmentEvent.findMany({
      where: { appointmentId },
      orderBy: { createdAt: 'asc' },
    });
    const authors = new Map<string, string>();
    if (appointment.autoCompletedAt && m.role !== 'staff') {
      const ids = events.flatMap((e) => (e.actorUserId ? [e.actorUserId] : []));
      const users = await this.prisma.user.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true },
      });
      for (const user of users) authors.set(user.id, user.name);
    }
    const firsts = await this.firstCompleted([appointment]);
    const coupons = await this.visitCoupons.usedOn(this.prisma, [appointment]);
    const rights = await this.visitRights(m, userId, locationId);
    const prices = showsPrices(m, appointment, rights);
    const bonuses =
      appointment.status === 'completed' &&
      !appointment.paidAt &&
      !appointment.bonusServiceGrosze &&
      prices
        ? await this.ledger.allocationForVisit(this.prisma, appointment)
        : { service: 0, products: 0 };
    return {
      ...this.toResponse(appointment, m, firsts, coupons, rights),
      ...(appointment.autoCompletedAt
        ? { autoCompletedAt: appointment.autoCompletedAt.toISOString() }
        : {}),
      ...(appointment.status === 'completed' && prices
        ? {
            paidBonusGrosze: appointment.bonusServiceGrosze + appointment.bonusProductGrosze,
            ...(appointment.tipMethod
              ? {
                  tipMethod:
                    appointment.checkoutMethod === 'voucher'
                      ? ('voucher' as const)
                      : appointment.tipMethod,
                  tipPaidOut: appointment.tipPaidOut,
                }
              : {}),
            ...(appointment.checkoutMethod
              ? {
                  checkoutMethod: appointment.checkoutMethod,
                  splitCashGrosze: appointment.splitCashGrosze,
                  checkoutServices: appointment.checkoutServices as {
                    id: string;
                    name: string;
                    priceGrosze: number;
                  }[],
                }
              : {}),
            ...(!appointment.paidAt
              ? {
                  serviceOptions: await extraServices(this.prisma, appointment),
                  ...(await checkoutLines(this.prisma, appointmentId)),
                }
              : {}),
          }
        : {}),
      ...(prices ? await this.salesTax(appointment) : {}),
      availableBonusGrosze: bonuses.service + bonuses.products,
      // Only the sales tax needs to know what the bonuses pay for.
      ...(addsSalesTax(appointment.location)
        ? { availableBonusServiceGrosze: bonuses.service }
        : {}),
      history: (rights.full(appointment.staffId) ? events : []).map((e) => ({
        ...toHistory(e, prices),
        ...(e.actorUserId && authors.has(e.actorUserId)
          ? { actorName: authors.get(e.actorUserId) }
          : {}),
      })),
    };
  }

  /** Only in the USA: what the payment took, before it what the bill would have as it is now. */
  private async salesTax(
    a: Loaded,
  ): Promise<Pick<AppointmentDetailResponse, 'salesTax' | 'productsGrosze'> | undefined> {
    if (!addsSalesTax(a.location) || !['confirmed', 'completed'].includes(a.status)) return;
    const { productsGrosze } = await checkoutLines(this.prisma, a.id);
    const { date } = instantToLocal(a.startAt.getTime(), a.location.timezone);
    const history = await salesTaxHistory(this.prisma, a.location);
    return {
      salesTax: taxFields(visitTax(history, date, a, productsGrosze)!),
      // Before the payment it is there anyway.
      ...(a.paidAt ? { productsGrosze } : {}),
    };
  }

  async lastVisit(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
  ): Promise<LastVisitResponse> {
    const current = await this.visible(m, userId, locationId, appointmentId);
    const colleagues = mayReadColleagueHistory(m);
    if (!colleagues && current.staff.userId !== userId) throw forbidden();
    const { customer } = current;
    if (!customer || customer.anonymizedAt || customer.organizationId !== m.organizationId)
      return { lastVisit: null };

    // Apply the same scope before choosing the latest visit and before measuring gaps.
    const where: Prisma.AppointmentWhereInput = {
      locationId,
      customerId: customer.id,
      status: 'completed',
      startAt: { lt: current.startAt },
      ...(!colleagues ? { staff: { userId } } : {}),
    };
    const [previous, starts] = await Promise.all([
      this.prisma.appointment.findFirst({
        where,
        orderBy: [{ startAt: 'desc' }, { id: 'desc' }],
        select: {
          startAt: true,
          service: include.service,
          staff: { select: { id: true, displayName: true } },
          note: true,
          usedProducts: {
            where: { product: { locationId } },
            orderBy: { productId: 'asc' },
            select: { product: { select: { id: true, name: true } } },
          },
        },
      }),
      this.prisma.appointment.findMany({
        where,
        select: { startAt: true },
        orderBy: { startAt: 'asc' },
      }),
    ]);
    if (!previous) return { lastVisit: null };
    return {
      lastVisit: {
        start: previous.startAt.toISOString(),
        date: instantToLocal(+previous.startAt, current.location.timezone).date,
        service: previous.service,
        staff: previous.staff,
        note: previous.note,
        usedProducts: previous.usedProducts.map(({ product }) => product),
        rhythmDays: rhythm(starts.map(({ startAt }) => startAt)),
        wishes: m.permissions.viewClientNotes ? toWishes(customer) : null,
      },
    };
  }

  async setVisitNote(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
    { note, version }: SetVisitNoteInput,
  ): Promise<AppointmentDetailResponse> {
    const visit = await this.changeable(m, userId, locationId, appointmentId);
    if (
      m.role === 'staff' &&
      visit.staff.userId !== userId &&
      !(mayReadColleagueHistory(m) && m.permissions.editClientNotes)
    )
      throw forbidden();
    if (visit.status !== 'completed')
      throw new AppException(
        HttpStatus.CONFLICT,
        'NOT_COMPLETED',
        'Only completed visits can have their note changed',
      );
    if (visit.version !== version) throw versionConflict();
    if (visit.customer?.anonymizedAt) throw customerAnonymized();
    if (note !== visit.note) {
      await this.prisma.$transaction(async (tx) => {
        const updated = await tx.appointment.updateMany({
          where: { id: visit.id, locationId, status: 'completed', version },
          data: { note, version: { increment: 1 } },
        });
        if (updated.count !== 1) throw versionConflict();
        if (visit.customerId)
          await this.checkBookedCustomer(tx, m.organizationId, visit.customerId);
        await this.writer.event(tx, visit.id, 'visit_note', 'staff', userId);
      });
    }
    return this.get(m, userId, locationId, appointmentId);
  }

  /** A booking entered by the salon (phone call, walk-in). Confirmed immediately. */
  async create(
    m: MembershipContext,
    userId: string,
    locationId: string,
    input: CreateAppointmentInput,
  ): Promise<AppointmentDetailResponse> {
    const location = await this.access.readable(m, locationId);
    if (await shiftReminder(this.prisma, location, m, userId)) throw forbidden();
    await this.assertMayActFor(m, userId, locationId, input.staffId, 'createOwnAppointments');
    this.assertMayBookOutsideHours(m, input.allowOutsideHours);

    const { service, staff } = await this.offered(locationId, input);
    if (input.alreadyHappened) {
      // Marking "came" (and "paid") is a change to the visit, so it needs that right too.
      await this.assertMayActFor(m, userId, locationId, staff.id, 'changeOwnAppointments');
      this.assertRecentPast(location, input.start);
    } else {
      if (input.start < Date.now()) {
        throw new AppException(
          HttpStatus.BAD_REQUEST,
          'IN_THE_PAST',
          'This time has already passed',
        );
      }
      if (!input.allowOutsideHours) {
        await this.assertWithinHours(
          location,
          service.id,
          staff.id,
          input.start,
          undefined,
          input.durationMinutes,
        );
      }
    }

    const { offer, price } = await this.priced(location, service, staff.id, input.start);
    const durationMinutes = input.durationMinutes ?? offer.durationMinutes;
    const times = timesFor(input.start, { ...service, durationMinutes });
    const created = await this.writer.write(staff.id, times, async (tx) => {
      // The exclusion constraint covers held and confirmed visits only. Check completed
      // visits under the same staff lock, even when working hours are overridden.
      await this.assertSlotFree(tx, staff.id, times);
      const customer = input.waitlistEntryId
        ? await this.takeFromWaitlist(tx, m, userId, location, input, durationMinutes)
        : await this.resolveCustomer(tx, m, userId, input);
      // Lock before the FK insert: a simultaneous merge can retire the selected card.
      await this.checkBookedCustomer(tx, location.organizationId, customer.id);
      const appointment = await tx.appointment.create({
        data: {
          locationId,
          staffId: staff.id,
          serviceId: service.id,
          customerId: customer.id,
          status: 'confirmed',
          source: 'manual',
          ...times,
          ...price,
          durationMinutes,
          bufferMinutes: service.bufferMinutes,
          note: input.note ?? null,
          locale: customer.locale,
          createdByUserId: userId,
        },
      });
      if (input.alreadyHappened) {
        const now = new Date();
        const tax = input.paid
          ? await taxForBill(tx, { ...appointment, location }, appointment, 0)
          : null;
        await refuseUnseenTax(tx, userId, sumTax(tax), input.dueGrosze);
        // The sum on the screen: the price or the sales tax may have changed meanwhile.
        if (
          input.dueGrosze !== undefined &&
          input.dueGrosze !== appointment.priceGrosze - appointment.discountGrosze + sumTax(tax)
        )
          throw versionConflict();
        const done = await tx.appointment.update({
          where: { id: appointment.id },
          data: {
            status: 'completed',
            version: { increment: 1 },
            ...(input.paid
              ? {
                  paidAt: now,
                  paidByUserId: userId,
                  paymentMethod: input.paymentMethod ?? null,
                  ...tax,
                }
              : {}),
          },
        });
        await this.writer.event(tx, appointment.id, 'created', 'staff', userId, {
          alreadyHappened: true,
        });
        await this.writer.event(tx, appointment.id, 'completed', 'staff', userId);
        if (input.paid) {
          const earned = await this.ledger.earnForVisit(
            tx,
            {
              id: done.id,
              organizationId: location.organizationId,
              serviceId: service.id,
              customerId: customer.id,
              priceGrosze: done.priceGrosze,
            },
            userId,
          );
          await this.writer.event(tx, appointment.id, 'paid', 'staff', userId, {
            loyaltyEarned: earned,
            ...(input.paymentMethod ? { method: input.paymentMethod } : {}),
          });
        }
        // No emails: the client was there and the visit is over.
        return done;
      }
      await this.writer.event(tx, appointment.id, 'created', 'staff', userId, {
        outsideHours: input.allowOutsideHours,
      });
      // Audit EJ fix: "Odłóż na następną wizytę" chosen on an earlier visit comes to this one.
      await moveChosenToVisit(tx, appointment);
      await this.scheduleClientNotifications(tx, appointment, input.skipConfirmation);
      return appointment;
    });
    if (input.alreadyHappened) await finishMarkedShift(this.prisma, m, userId, created);
    return this.get(m, userId, locationId, created.id);
  }

  /** An active service of the salon and a specialist who does it. */
  private async offered(
    locationId: string,
    input: Pick<CreateAppointmentInput, 'serviceId' | 'staffId'>,
  ) {
    const service = await this.prisma.service.findFirst({
      where: { id: input.serviceId, locationId, active: true },
    });
    if (!service) throw notFound('Service');
    const staff = await this.prisma.staffMember.findFirst({
      where: { id: input.staffId, locationId, active: true },
      include: { services: { where: { serviceId: service.id } } },
    });
    if (!staff) throw notFound('Staff member');
    if (staff.services.length === 0) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'STAFF_SERVICE_MISMATCH',
        'This staff member does not offer this service',
      );
    }
    return { service, staff };
  }

  private async priced(location: Location, service: Service, staffId: string, start: number) {
    // The specialist's own price and duration of the service, if any (tasks 62, 70).
    const offer = await offerFor(this.prisma, staffId, service);
    // The salon's happy hours (task 16) set the price for this staff member and time.
    const price = await this.happyHours.priceFor(this.prisma, location, {
      staffId,
      serviceId: service.id,
      start,
      listPriceGrosze: offer.priceGrosze,
    });
    return { offer, price };
  }

  /** What `create` would take for a visit at this time: shown before it is written down as paid. */
  async priceQuote(
    m: MembershipContext,
    userId: string,
    locationId: string,
    input: VisitPriceQuery,
  ): Promise<VisitPriceQuote> {
    const location = await this.access.readable(m, locationId);
    await this.assertMayActFor(m, userId, locationId, input.staffId, 'createOwnAppointments');
    const { service, staff } = await this.offered(locationId, input);
    const { price } = await this.priced(location, service, staff.id, input.start);
    const { priceGrosze } = price;
    const tax = await taxForBill(
      this.prisma,
      { startAt: new Date(input.start), location },
      { priceGrosze, discountGrosze: 0, bonusServiceGrosze: 0, bonusProductGrosze: 0 },
      0,
    );
    return {
      priceGrosze,
      ...(tax ? { salesTax: taxFields(tax) } : {}),
      dueGrosze: priceGrosze + sumTax(tax),
    };
  }

  async reschedule(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
    input: RescheduleInput,
  ): Promise<AppointmentDetailResponse> {
    const appointment = await this.findVisible(m, userId, locationId, appointmentId);
    const staffId = input.staffId ?? appointment.staffId;
    await this.assertMayActFor(m, userId, locationId, appointment.staffId, 'changeOwnAppointments');
    await this.assertMayActFor(m, userId, locationId, staffId, 'changeOwnAppointments');
    assertCorrection(m, appointment);
    this.assertMayBookOutsideHours(m, input.allowOutsideHours);
    if (appointment.status !== 'confirmed' || appointment.version !== input.version)
      throw versionConflict();
    if (staffId !== appointment.staffId) {
      const offers = await this.prisma.staffService.count({
        where: { staffId, serviceId: appointment.serviceId, staff: { locationId, active: true } },
      });
      if (offers === 0) {
        throw new AppException(
          HttpStatus.BAD_REQUEST,
          'STAFF_SERVICE_MISMATCH',
          'This staff member does not offer this service',
        );
      }
    }
    const now = Date.now();
    const durationMinutes = input.durationMinutes ?? appointment.durationMinutes;
    if (input.start < now) {
      const inProgress =
        input.start === appointment.startAt.getTime() &&
        staffId === appointment.staffId &&
        now < appointment.endAt.getTime();
      // A running visit can only grow, except for the exact reversal of one's own
      // recent extension. The version check in writer.move also covers a concurrent edit.
      const canResize =
        inProgress &&
        (durationMinutes > appointment.durationMinutes ||
          (durationMinutes < appointment.durationMinutes &&
            (await this.undoesExtension(appointment, userId, durationMinutes))));
      if (!canResize)
        throw new AppException(
          HttpStatus.BAD_REQUEST,
          'IN_THE_PAST',
          'This time has already passed',
        );
    }
    // Keep the service's current buffer, the same one the
    // free-time check below uses.
    const { bufferMinutes } = await this.prisma.service.findUniqueOrThrow({
      where: { id: appointment.serviceId },
      select: { bufferMinutes: true },
    });
    const times = {
      ...timesFor(input.start, { durationMinutes, bufferMinutes }),
      durationMinutes,
      bufferMinutes,
    };
    if (!input.allowOutsideHours) {
      // A block over the visit is no reason to refuse a change that takes no more blocked time.
      const taken = newlyTaken(appointment, staffId, times);
      await this.assertWithinHours(
        appointment.location,
        appointment.serviceId,
        staffId,
        input.start,
        appointment.id,
        durationMinutes,
        !(await anyBlocked(this.prisma, staffId, taken)),
      );
    }
    await this.writer.move(appointment, staffId, times, input.version, async (tx, version) => {
      // The move is still uncommitted and holds the destination staff lock.
      if (appointment.customerId) {
        await this.checkBookedCustomer(tx, m.organizationId, appointment.customerId);
      }
      await this.assertSlotFree(tx, staffId, times, appointment.id);
      await recheckMovedPromo(tx, appointment, staffId, input.start, this.happyHours, this.ledger);
      await this.writer.event(tx, appointment.id, 'rescheduled', 'staff', userId, {
        from: appointment.startAt.toISOString(),
        to: times.startAt.toISOString(),
        staffId,
        fromStaffId: appointment.staffId,
        ...(durationMinutes !== appointment.durationMinutes
          ? { fromEnd: appointment.endAt.toISOString(), toEnd: times.endAt.toISOString(), version }
          : {}),
      });
      await this.outbox.enqueueSalonChange(tx, appointment, version);
      await this.outbox.enqueueReminder(tx, appointment);
    });
    return this.get(m, userId, locationId, appointmentId);
  }

  private async undoesExtension(appointment: Appointment, userId: string, durationMinutes: number) {
    const original = JSON.stringify({
      version: appointment.version,
      from: appointment.startAt.toISOString(),
      fromStaffId: appointment.staffId,
      fromEnd: new Date(appointment.startAt.getTime() + durationMinutes * 60_000).toISOString(),
    });
    const matches = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT id FROM appointment_event
      WHERE appointment_id = ${appointment.id}::uuid AND actor_user_id = ${userId}::uuid
        AND actor = 'staff' AND type = 'rescheduled'
        AND created_at >= now() - interval '15 seconds'
        AND data @> ${original}::jsonb
      LIMIT 1`;
    return matches.length > 0;
  }

  async cancel(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
    input: CancelInput,
  ): Promise<AppointmentDetailResponse> {
    const appointment = await this.findVisible(m, userId, locationId, appointmentId);
    await this.assertMayActFor(m, userId, locationId, appointment.staffId, 'changeOwnAppointments');
    assertMayCancelLate(m, appointment.startAt);
    const cancelledAt = new Date();
    assertCorrection(m, appointment);
    if (appointment.version !== input.version) throw versionConflict();
    const correct =
      !!appointment.autoCompletedAt && appointment.status === 'completed' && !appointment.paidAt;
    await this.prisma.$transaction(async (tx) => {
      const result = await tx.appointment.updateMany({
        where: {
          id: appointment.id,
          version: input.version,
          status: correct ? 'completed' : { in: ['confirmed', 'held'] },
        },
        data: {
          status: 'cancelled',
          cancelledAt,
          cancelledBy: input.cancelledBy,
          cancelReason: input.reason,
          version: { increment: 1 },
        },
      });
      if (result.count !== 1) throw versionConflict();
      await this.ledger.settleReservation(tx, appointment, false);
      if (correct) {
        if (await tx.productSale.count({ where: { appointmentId } })) throw versionConflict();
        await this.ledger.refundBonuses(tx, appointmentId, userId);
        await tx.appointment.update({
          where: { id: appointmentId },
          data: { bonusServiceGrosze: 0 },
        });
      }
      const voucherRefundGrosze = await refundVisitVouchers(tx, appointment, userId);
      // The coupons were not used after all: the client gets them back.
      const couponsReturned = await this.visitCoupons.releaseForVisit(tx, appointment.id);
      await this.writer.event(tx, appointment.id, 'cancelled', 'staff', userId, {
        reason: input.reason,
        cancelledBy: input.cancelledBy,
        ...(input.cancelledBy === 'customer'
          ? await sameDayMoveNotice(tx, appointmentId, appointment.location.timezone, cancelledAt)
          : {}),
        ...(correct ? { from: appointment.status, to: 'cancelled' } : {}),
        ...(couponsReturned > 0 ? { couponsReturned } : {}),
        ...(voucherRefundGrosze > 0 ? { voucherRefundGrosze } : {}),
      });
      if (appointment.status === 'confirmed' && appointment.customer?.email) {
        await this.outbox.enqueue(tx, 'client_cancelled', {
          appointmentId: appointment.id,
          version: input.version + 1,
          reason: input.reason,
        });
      }
    });
    return this.get(m, userId, locationId, appointmentId);
  }

  /**
   * Task 161b: the salon accepts a visit booked by a client its cancellation guard marks with
   * "approval". The client then gets the usual confirmation and the reminder. To refuse the
   * visit, the salon cancels it with a reason (the client gets the cancellation email).
   */
  async approve(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
    input: ApproveInput,
  ): Promise<AppointmentDetailResponse> {
    const appointment = await this.findVisible(m, userId, locationId, appointmentId);
    await this.assertMayActFor(m, userId, locationId, appointment.staffId, 'changeOwnAppointments');
    assertCorrection(m, appointment);
    if (appointment.status !== 'confirmed' || appointment.approvalRequestedAt === null) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'NOT_AWAITING_APPROVAL',
        'This visit does not wait for the salon',
      );
    }
    await this.prisma.$transaction(async (tx) => {
      const result = await tx.appointment.updateMany({
        where: {
          id: appointment.id,
          version: input.version,
          status: 'confirmed',
          approvalRequestedAt: { not: null },
        },
        data: { approvalRequestedAt: null, version: { increment: 1 } },
      });
      if (result.count !== 1) throw versionConflict();
      await this.writer.event(tx, appointment.id, 'approved', 'staff', userId);
      await this.scheduleClientNotifications(tx, { ...appointment, version: input.version + 1 });
    });
    return this.get(m, userId, locationId, appointmentId);
  }

  /** "Came" / "did not come" — only once the appointment has started. */
  async setStatus(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
    input: SetStatusInput,
  ): Promise<AppointmentDetailResponse> {
    const appointment = await this.findVisible(m, userId, locationId, appointmentId);
    await this.assertMayActFor(m, userId, locationId, appointment.staffId, 'changeOwnAppointments');
    assertCorrection(m, appointment);
    if (appointment.version !== input.version) throw versionConflict();
    if (appointment.startAt.getTime() > Date.now()) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'NOT_STARTED',
        'The appointment has not started yet',
      );
    }
    await this.prisma.$transaction(async (tx) => {
      if (appointment.status === 'no_show' && input.status === 'completed') {
        // A no-show freed this time. Another visit may have taken it since.
        await lockStaff(tx, appointment.staffId);
        if (
          await linkedBusy(
            tx,
            { staffId: appointment.staffId },
            appointment.startAt,
            appointment.blockedUntil,
          )
        )
          throw slotTaken();
        await this.assertSlotFree(tx, appointment.staffId, appointment);
      }
      // A visit that is no longer "came" is no longer paid either: what it earned is taken back.
      const unpay = input.status !== 'completed' && appointment.paidAt !== null;
      const result = await tx.appointment.updateMany({
        where: {
          id: appointment.id,
          version: input.version,
          status: { in: ['confirmed', 'completed', 'no_show'] },
        },
        data: {
          status: input.status,
          version: { increment: 1 },
          ...(unpay
            ? {
                paidAt: null,
                paidByUserId: null,
                paymentMethod: null,
                bonusServiceGrosze: 0,
                bonusProductGrosze: 0,
                ...NO_TAX,
              }
            : {}),
        },
      });
      if (result.count !== 1) throw versionConflict();
      // Task 615b: products sold at a "came" visit took pieces from the shelf and are in the
      // products report and the client's purchases; a visit that did not take place cannot keep
      // them, so they are removed first (which puts the pieces back) — on purpose, by hand.
      // Counted after the update holds the visit's row (task 622), so a sale made at the same
      // moment (it locks the same row) is either seen here or refused there.
      if (appointment.status === 'completed' && input.status !== 'completed') {
        const sold = await tx.productSale.count({ where: { appointmentId: appointment.id } });
        if (sold > 0) {
          throw new AppException(
            HttpStatus.CONFLICT,
            'HAS_PRODUCT_SALES',
            'Remove the products sold at this visit before marking it as not having taken place',
          );
        }
      }
      await this.ledger.settleReservation(tx, appointment, input.status === 'completed');
      if (unpay) {
        await recordCorrection(tx, appointment, userId, 'no_show');
        await undoCheckout(tx, appointment, userId);
      }
      if (input.status === 'no_show' && !unpay && appointment.bonusServiceGrosze) {
        await this.ledger.refundBonuses(tx, appointment.id, userId);
        await tx.appointment.update({
          where: { id: appointmentId },
          data: { bonusServiceGrosze: 0 },
        });
      }
      // A no-show releases the stock immediately. The client and the shop must see the
      // same outcome, even if attendance is corrected after someone else reserves the stock.
      if (input.status === 'no_show') {
        await tx.productReservation.updateMany({
          where: { appointmentId, status: 'reserved' },
          data: { status: 'expired' },
        });
      }
      const taken = unpay ? await this.ledger.reverseForVisit(tx, appointment.id, userId) : 0;
      if (unpay) await this.ledger.reverseReferral(tx, appointment.id, userId);
      if (unpay) await this.ledger.refundBonuses(tx, appointment.id, userId);
      // "Did not come": the coupons were not used after all, the client gets them back.
      const couponsReturned =
        input.status === 'no_show'
          ? await this.visitCoupons.releaseForVisit(tx, appointment.id)
          : 0;
      const data = {
        ...(appointment.autoCompletedAt ? { from: appointment.status, to: input.status } : {}),
        ...(taken > 0 ? { loyaltyTakenBack: taken } : {}),
        ...(couponsReturned > 0 ? { couponsReturned } : {}),
      };
      await this.writer.event(
        tx,
        appointment.id,
        input.status,
        'staff',
        userId,
        Object.keys(data).length > 0 ? data : undefined,
      );
    });
    await finishMarkedShift(this.prisma, m, userId, appointment);
    return this.get(m, userId, locationId, appointmentId);
  }

  /** Settle only the missed visits from the accepted notice. The current bill, loyalty
   * and the guard's incident counters are independent of this acknowledgement. */
  async payNoShows(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
    version: number,
  ): Promise<AppointmentDetailResponse> {
    const visit = await this.findVisible(m, userId, locationId, appointmentId);
    const rights = await this.visitRights(m, userId, locationId);
    if (!rights.mayChange(visit.staffId) || !showsPrices(m, visit, rights)) throw forbidden();
    if (visit.paidAt) assertCorrection(m, visit);
    const { customerId, owedGrosze } = visit;
    if (
      visit.version !== version ||
      !customerId ||
      owedGrosze === null ||
      owedGrosze <= 0 ||
      (visit.status !== 'confirmed' && visit.status !== 'completed')
    )
      throw versionConflict();

    await this.prisma.$transaction(async (tx) => {
      // A client can accept the same notice on multiple bookings, or book again
      // after another missed visit. Only deduct the overlap between their notices.
      const notices = await tx.appointment.findMany({
        where: {
          locationId,
          customerId,
          owedGrosze: { gt: 0 },
          status: { in: ['confirmed', 'completed'] },
        },
        select: {
          id: true,
          version: true,
          owedGrosze: true,
          createdAt: true,
          events: { where: { type: 'confirmed' }, select: { createdAt: true }, take: 1 },
        },
      });
      const current = notices.find((a) => a.id === appointmentId);
      if (!current || current.version !== version || current.owedGrosze !== owedGrosze)
        throw versionConflict();
      const noticeTime = (a: (typeof notices)[number]) => a.events[0]?.createdAt ?? a.createdAt;
      const notice = noticeTime(current);
      const lookback = GUARD_LOOKBACK_DAYS * 86_400_000;
      const release = await tx.cancellationGuardRelease.findFirst({
        where: { locationId, customerId },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      });
      // Claim the missed visits first, even if two different bookings carry the same notice.
      const missed = await tx.appointment.updateManyAndReturn({
        where: {
          locationId,
          customerId,
          status: 'no_show',
          noShowPaidAt: null,
          startAt: {
            gte: new Date(+notice - lookback),
            gt: release?.createdAt,
            lte: notice,
          },
        },
        data: { noShowPaidAt: new Date() },
        select: { startAt: true, priceGrosze: true, discountGrosze: true },
      });
      const amountGrosze = owedGrosze;
      for (const booking of notices) {
        const at = +noticeTime(booking);
        const paid = missed.reduce(
          (sum, a) =>
            +a.startAt >= at - lookback && +a.startAt <= at
              ? sum + Math.max(0, a.priceGrosze - a.discountGrosze)
              : sum,
          0,
        );
        if (booking.id === appointmentId && paid !== amountGrosze) throw versionConflict();
        if (!paid || !booking.owedGrosze) continue;
        const remaining = Math.max(0, booking.owedGrosze - paid);
        const saved = await tx.appointment.updateMany({
          where: {
            id: booking.id,
            locationId,
            customerId,
            version: booking.version,
            owedGrosze: booking.owedGrosze,
          },
          data: { owedGrosze: remaining || null, version: { increment: 1 } },
        });
        if (saved.count !== 1) throw versionConflict();
      }
      await this.writer.event(tx, appointmentId, 'no_shows_paid', 'staff', userId, {
        amountGrosze,
      });
    });
    return this.get(m, userId, locationId, appointmentId);
  }

  /**
   * "Paid" / "not paid (refund)" on a visit marked as "came". Until payments exist, this
   * mark is the payment confirmation that loyalty needs: paid → cashback by the
   * salon's rules, not paid → taken back. The visit's version makes double clicks harmless.
   * D-02 (owner 08.12.2026): whoever may change the visit takes the payment, also with the
   * client's bonuses — a specialist on their own visits, others' visits need
   * "manageAllAppointments".
   */
  async setPaid(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
    input: SetPaidInput,
  ): Promise<AppointmentDetailResponse> {
    const appointment = await this.findVisible(m, userId, locationId, appointmentId);
    await this.assertMayActFor(m, userId, locationId, appointment.staffId, 'changeOwnAppointments');
    if (appointment.paidAt) {
      assertCorrection(m, appointment);
      if (
        input.checkout ||
        (appointment.checkoutMethod && input.paid && input.method !== undefined)
      )
        throw versionConflict();
    }
    if (appointment.bonusServiceGrosze && input.bonusGrosze && !appointment.paidAt)
      throw versionConflict();
    if (input.paid && appointment.status !== 'completed') {
      throw new AppException(
        HttpStatus.CONFLICT,
        'NOT_COMPLETED',
        'Only a visit marked as "came" can be paid',
      );
    }
    if (appointment.version !== input.version) throw versionConflict();
    if (input.paid === (appointment.paidAt !== null)) {
      if (
        input.bonusGrosze &&
        input.bonusGrosze !== appointment.bonusServiceGrosze + appointment.bonusProductGrosze
      )
        throw versionConflict();
      // Task 227: a paid visit keeps its loyalty; only how it was paid changes.
      const changed = input.method !== undefined && input.method !== appointment.paymentMethod;
      if (input.paid && !changed && input.paymentNote !== undefined)
        return this.setPaymentNote(m, userId, locationId, appointmentId, {
          paymentNote: input.paymentNote,
        });
      if (input.paid && changed) {
        await this.prisma.$transaction(async (tx) => {
          const result = await tx.appointment.updateMany({
            where: { id: appointment.id, version: input.version, paidAt: { not: null } },
            data: {
              paymentMethod: input.method ?? null,
              paymentNote: input.paymentNote,
              version: { increment: 1 },
            },
          });
          if (result.count !== 1) throw versionConflict();
          await this.writer.event(tx, appointment.id, 'payment_method', 'staff', userId, {
            from: appointment.paymentMethod,
            to: input.method ?? null,
          });
        });
        await finishMarkedShift(this.prisma, m, userId, appointment);
      }
      return this.get(m, userId, locationId, appointmentId);
    }
    await retryDeadlock(this.prisma, async (tx) => {
      const result = await tx.appointment.updateMany({
        where: {
          id: appointment.id,
          version: input.version,
          paidAt: input.paid ? null : { not: null },
          ...(input.paid ? { status: 'completed' as const } : {}),
        },
        data: {
          paidAt: input.paid ? new Date() : null,
          bonusServiceGrosze: input.paid ? appointment.bonusServiceGrosze : 0,
          bonusProductGrosze: 0,
          paidByUserId: input.paid ? userId : null,
          paymentMethod: input.paid ? (input.method ?? null) : null,
          ...NO_TAX,
          // undefined keeps the note: a payment taken back and made again is the same story.
          paymentNote: input.paymentNote,
          version: { increment: 1 },
        },
      });
      if (result.count !== 1) throw versionConflict();
      if (input.paid) {
        const atCheckout = input.checkout
          ? await checkout(tx, appointment, input.checkout, userId)
          : null;
        const settled = atCheckout?.settled;
        const bonus = input.bonusGrosze
          ? await this.ledger.payWithBonuses(tx, appointment, input.bonusGrosze, userId)
          : { bonusServiceGrosze: appointment.bonusServiceGrosze, bonusProductGrosze: 0 };
        const { tax, returned } = atCheckout
          ? { tax: 0, returned: atCheckout.returned }
          : await this.takeTax(tx, appointment, bonus, input.dueGrosze, userId);
        const sales = appointment.bookedInApp
          ? await tx.productSale.findMany({
              where: { appointmentId },
              select: { quantity: true, unitPriceGrosze: true },
            })
          : [];
        const productTotal = sales.reduce(
          (sum, sale) => sum + sale.quantity * sale.unitPriceGrosze,
          0,
        );
        const earned = await this.ledger.earnForVisit(
          tx,
          {
            id: appointment.id,
            organizationId: appointment.location.organizationId,
            serviceId: appointment.serviceId,
            customerId: appointment.customerId,
            // Earned on what the client actually paid, after coupons.
            priceGrosze:
              (settled ?? appointment).priceGrosze -
              (settled ?? appointment).discountGrosze -
              bonus.bonusServiceGrosze,
            productGrosze: productTotal - bonus.bonusProductGrosze,
          },
          userId,
        );
        // "Refer a friend": the client whose code is on this visit gets the promised bonuses.
        await this.ledger.rewardReferral(tx, appointment.id, userId);
        await recordCorrection(tx, appointment, userId, 'repayment');
        await this.writer.event(tx, appointment.id, 'paid', 'staff', userId, {
          loyaltyEarned: earned,
          ...(appointment.autoCompletedAt ? { from: null, to: input.method ?? 'paid' } : {}),
          ...(settled
            ? {
                from: {
                  priceGrosze: appointment.priceGrosze,
                  discountGrosze: appointment.discountGrosze,
                  tipGrosze: appointment.tipGrosze,
                },
                to: settled,
              }
            : {}),
          ...(input.method ? { method: input.method } : {}),
          ...(tax ? { salesTaxGrosze: tax } : {}),
          ...(returned ? { voucherReturnedGrosze: returned } : {}),
          ...(input.bonusGrosze ? { bonusGrosze: input.bonusGrosze } : {}),
        });
      } else {
        await recordCorrection(tx, appointment, userId, 'refund', input.reason);
        await undoCheckout(tx, appointment, userId);
        const taken = await this.ledger.reverseForVisit(tx, appointment.id, userId);
        await this.ledger.reverseReferral(tx, appointment.id, userId);
        await this.ledger.refundBonuses(tx, appointment.id, userId);
        await this.writer.event(tx, appointment.id, 'unpaid', 'staff', userId, {
          loyaltyTakenBack: taken,
          ...(appointment.autoCompletedAt ? { from: appointment.paymentMethod, to: null } : {}),
        });
      }
    });
    await finishMarkedShift(this.prisma, m, userId, appointment);
    return this.get(m, userId, locationId, appointmentId);
  }

  /**
   * The sales tax of a visit paid without the checkout, and what goes back to the gift vouchers that
   * paid more than the bill has now. `dueGrosze` is the sum the screen has shown: another one here,
   * or none while there is tax, is refused.
   */
  private async takeTax(
    tx: Prisma.TransactionClient,
    a: Loaded,
    bonus: { bonusServiceGrosze: number; bonusProductGrosze: number },
    dueGrosze: number | undefined,
    userId: string,
  ): Promise<{ tax: number; returned: number }> {
    const american = addsSalesTax(a.location);
    if (!american && dueGrosze === undefined) return { tax: 0, returned: 0 };
    const { productsGrosze, voucherGrosze } = await checkoutLines(tx, a.id);
    const tax = await taxForBill(tx, a, { ...a, ...bonus }, productsGrosze);
    await refuseUnseenTax(tx, userId, sumTax(tax), dueGrosze);
    const due =
      a.priceGrosze -
      a.discountGrosze -
      bonus.bonusServiceGrosze +
      productsGrosze -
      bonus.bonusProductGrosze +
      sumTax(tax) -
      voucherGrosze;
    if (dueGrosze !== undefined && dueGrosze !== Math.max(0, due)) throw versionConflict();
    const returned = american ? Math.max(0, -due) : 0;
    if (returned) await returnExcess(tx, a.id, returned, userId);
    if (tax) await tx.appointment.update({ where: { id: a.id }, data: tax });
    return { tax: sumTax(tax), returned };
  }

  /**
   * Task 229: the tip the client left on a visit that took place. Only a note for the report
   * and the till — not part of the revenue, no loyalty. 0 clears it.
   */
  async setTip(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
    input: SetTipInput,
  ): Promise<AppointmentDetailResponse> {
    const appointment = await this.findVisible(m, userId, locationId, appointmentId);
    await this.assertMayActFor(m, userId, locationId, appointment.staffId, 'changeOwnAppointments');
    assertCorrection(m, appointment);
    if (appointment.checkoutMethod) throw versionConflict();
    if (appointment.status !== 'completed') {
      throw new AppException(
        HttpStatus.CONFLICT,
        'NOT_COMPLETED',
        'Only a visit marked as "came" can have a tip',
      );
    }
    if (appointment.version !== input.version) throw versionConflict();
    if (appointment.tipGrosze === input.tipGrosze) {
      return this.get(m, userId, locationId, appointmentId);
    }
    await this.prisma.$transaction(async (tx) => {
      const result = await tx.appointment.updateMany({
        where: { id: appointment.id, version: input.version, status: 'completed' },
        data: { tipGrosze: input.tipGrosze, version: { increment: 1 } },
      });
      if (result.count !== 1) throw versionConflict();
      await this.writer.event(tx, appointment.id, 'tip', 'staff', userId, {
        from: appointment.tipGrosze,
        to: input.tipGrosze,
      });
    });
    await finishMarkedShift(this.prisma, m, userId, appointment);
    return this.get(m, userId, locationId, appointmentId);
  }

  /**
   * The note about the payment. It changes no amount, so the version stays: the specialist's
   * finished shift is confirmed together with the versions of its visits.
   */
  async setPaymentNote(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
    { paymentNote }: SetPaymentNoteInput,
  ): Promise<AppointmentDetailResponse> {
    const appointment = await this.findVisible(m, userId, locationId, appointmentId);
    await this.assertMayActFor(m, userId, locationId, appointment.staffId, 'changeOwnAppointments');
    if (appointment.paidAt) assertCorrection(m, appointment);
    await this.prisma.$transaction(async (tx) => {
      const result = await tx.appointment.updateMany({
        where: { id: appointment.id, status: 'completed' },
        data: { paymentNote },
      });
      if (result.count !== 1) {
        throw new AppException(
          HttpStatus.CONFLICT,
          'NOT_COMPLETED',
          'Only a visit marked as "came" can have a payment note',
        );
      }
      // The text itself is personal data, so the history only tells that it changed.
      if (paymentNote !== appointment.paymentNote)
        await this.writer.event(tx, appointment.id, 'payment_note', 'staff', userId);
    });
    return this.get(m, userId, locationId, appointmentId);
  }

  // ── Loyalty coupons on a visit (task 10d) ─────────────

  /** Coupons used on the visit and the client's other unused coupons, with what each would take off. */
  async coupons(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
  ): Promise<VisitCouponsResponse> {
    const appointment = await this.findVisible(m, userId, locationId, appointmentId);
    await this.assertMayActFor(m, userId, locationId, appointment.staffId, 'changeOwnAppointments');
    // D-02: the amounts for whoever takes the payment of a visit that took place.
    return this.visitCoupons.overview(
      this.prisma,
      toCouponVisit(appointment, appointment.version),
      showsPrices(m, appointment, { mayChange: () => true, full: () => true }),
    );
  }

  /**
   * Uses the client's coupon on a booked or "came" visit that is not paid yet. Whoever may
   * change the visit may do it; the salon's rules are checked here, not in the app.
   */
  async applyCoupon(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
    input: ApplyVisitCouponInput,
  ): Promise<AppointmentDetailResponse> {
    const appointment = await this.findVisible(m, userId, locationId, appointmentId);
    await this.assertMayActFor(m, userId, locationId, appointment.staffId, 'changeOwnAppointments');
    assertCorrection(m, appointment);
    assertCouponsChangeable(appointment, input.version);
    const visit = toCouponVisit(appointment, input.version);
    await this.prisma.$transaction(async (tx) => {
      const coupon = await this.visitCoupons.findForVisit(tx, visit, input);
      const rules = await this.visitCoupons.rules(tx, visit.organizationId);
      const discountGrosze = await this.visitCoupons.apply(tx, visit, coupon, rules);
      await this.writer.event(tx, appointment.id, 'coupon_applied', 'staff', userId, {
        couponId: coupon.id,
        code: coupon.code,
        name: coupon.name,
        ...(appointment.autoCompletedAt
          ? {
              from: appointment.discountGrosze,
              to: appointment.discountGrosze - appointment.promoDiscountGrosze + discountGrosze,
            }
          : {}),
        discountGrosze,
      });
    });
    return this.get(m, userId, locationId, appointmentId);
  }

  /** Takes a coupon off a visit that is not paid yet; the client can use it again. */
  async removeCoupon(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
    couponId: string,
    input: RemoveVisitCouponInput,
  ): Promise<AppointmentDetailResponse> {
    const appointment = await this.findVisible(m, userId, locationId, appointmentId);
    await this.assertMayActFor(m, userId, locationId, appointment.staffId, 'changeOwnAppointments');
    assertCorrection(m, appointment);
    assertCouponsChangeable(appointment, input.version);
    const visit = toCouponVisit(appointment, input.version);
    await this.prisma.$transaction(async (tx) => {
      const coupon = await this.visitCoupons.remove(tx, visit, couponId);
      await this.writer.event(tx, appointment.id, 'coupon_removed', 'staff', userId, {
        couponId: coupon.id,
        code: coupon.code,
        name: coupon.name,
        ...(appointment.autoCompletedAt
          ? {
              from: appointment.discountGrosze,
              to: appointment.discountGrosze - (coupon.discountGrosze ?? 0),
            }
          : {}),
      });
    });
    return this.get(m, userId, locationId, appointmentId);
  }

  // ── The client's tier discount on a visit (task 10e) ──

  /**
   * Uses the client's tier discount (their tier in the salon now) on a booked or "came" visit
   * that is not paid yet, by the same rules as coupons: maximum share, combining discounts.
   */
  async applyTierDiscount(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
    input: RemoveVisitCouponInput,
  ): Promise<AppointmentDetailResponse> {
    const appointment = await this.findVisible(m, userId, locationId, appointmentId);
    await this.assertMayActFor(m, userId, locationId, appointment.staffId, 'changeOwnAppointments');
    assertCorrection(m, appointment);
    assertCouponsChangeable(appointment, input.version);
    const visit = toCouponVisit(appointment, input.version);
    await this.prisma.$transaction(async (tx) => {
      const tier = await this.visitCoupons.applyTier(tx, visit);
      await this.writer.event(tx, appointment.id, 'tier_discount_applied', 'staff', userId, {
        name: tier.name,
        discountPercent: tier.discountPercent,
        ...(appointment.autoCompletedAt
          ? { from: appointment.promoDiscountGrosze, to: tier.discountGrosze }
          : {}),
        discountGrosze: tier.discountGrosze,
      });
    });
    return this.get(m, userId, locationId, appointmentId);
  }

  /** Takes the tier discount off a visit that is not paid yet; the price goes back up. */
  async removeTierDiscount(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
    input: RemoveVisitCouponInput,
  ): Promise<AppointmentDetailResponse> {
    const appointment = await this.findVisible(m, userId, locationId, appointmentId);
    await this.assertMayActFor(m, userId, locationId, appointment.staffId, 'changeOwnAppointments');
    assertCorrection(m, appointment);
    assertCouponsChangeable(appointment, input.version);
    const visit = toCouponVisit(appointment, input.version);
    await this.prisma.$transaction(async (tx) => {
      const removed = await this.visitCoupons.removeTier(tx, visit);
      await this.writer.event(tx, appointment.id, 'tier_discount_removed', 'staff', userId, {
        name: removed.name,
        ...(appointment.autoCompletedAt ? { from: removed.discountGrosze, to: 0 } : {}),
      });
    });
    return this.get(m, userId, locationId, appointmentId);
  }

  // ── Helpers ───────────────────────────────────────────

  /** Staff role: the staff profiles linked to the user at this location. Others: null (no limit). */
  private async ownStaffIds(
    m: MembershipContext,
    userId: string,
    locationId: string,
  ): Promise<string[] | null> {
    if (m.role !== 'staff') return null;
    const own = await this.prisma.staffMember.findMany({
      where: { locationId, userId },
      select: { id: true },
    });
    return own.map((s) => s.id);
  }

  /** Whose appointments the caller may see: null = everyone's at the location. */
  private async visibleStaffIds(
    m: MembershipContext,
    userId: string,
    locationId: string,
  ): Promise<string[] | null> {
    if (m.permissions.viewAllAppointments) return null;
    return this.ownStaffIds(m, userId, locationId);
  }

  /**
   * Own appointments need `ownPermission`; someone else's need manageAllAppointments.
   * Owners and managers have both.
   */
  private async assertMayActFor(
    m: MembershipContext,
    userId: string,
    locationId: string,
    staffId: string,
    ownPermission: 'createOwnAppointments' | 'changeOwnAppointments',
  ): Promise<void> {
    const own = await this.ownStaffIds(m, userId, locationId);
    const isOwn = own === null || own.includes(staffId);
    const allowed = isOwn ? m.permissions[ownPermission] : m.permissions.manageAllAppointments;
    if (!allowed) throw forbidden();
  }

  /** A visit entered afterwards: started today or yesterday (salon time), not in the future. */
  private assertRecentPast(location: Location, start: number): void {
    const now = Date.now();
    if (start > now) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'NOT_STARTED',
        'The appointment has not started yet',
      );
    }
    const yesterday = addDays(localToday(now, location.timezone), -1);
    if (start < zonedToInstant(yesterday, 0, location.timezone)) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'TOO_LONG_AGO',
        'A past visit can be entered for today or yesterday only',
      );
    }
  }

  private assertMayBookOutsideHours(m: MembershipContext, requested: boolean): void {
    if (requested && !m.permissions.bookOutsideHours) throw forbidden();
  }

  /**
   * Task 394: the visit if this member may see it and change it (own visits with
   * "changeOwnAppointments", others' with "manageAllAppointments"); 404 / 403 otherwise.
   */
  async changeable(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
  ): Promise<Loaded> {
    const appointment = await this.findVisible(m, userId, locationId, appointmentId);
    await this.assertMayActFor(m, userId, locationId, appointment.staffId, 'changeOwnAppointments');
    if (appointment.paidAt && appointment.autoCompletedAt) assertCorrection(m, appointment);
    return appointment;
  }

  /**
   * Fix 3 (28.11.2026, "Zamówienia"): the same rules as `visible` and `changeable`, for a list of
   * many visits read in one query: whose visits the member works with (null = everyone's at the
   * location) and whether they may change a visit of a given specialist.
   */
  async visitScope(
    m: MembershipContext,
    userId: string,
    locationId: string,
  ): Promise<{ staffIds: string[] | null; mayChange: (staffId: string) => boolean }> {
    await this.access.readable(m, locationId);
    const own = await this.ownStaffIds(m, userId, locationId);
    const staffIds = worksWithAllVisits(m.permissions) ? null : own;
    return { staffIds, mayChange: mayChangeOf(m, own) };
  }

  /** What this member may do with a visit of a given specialist, for the answers of this service. */
  private async visitRights(
    m: MembershipContext,
    userId: string,
    locationId: string,
  ): Promise<VisitRights> {
    const own = await this.ownStaffIds(m, userId, locationId);
    return {
      mayChange: mayChangeOf(m, own),
      full: fullOf(m, own),
      history: (staffId) => !own || own.includes(staffId) || mayReadColleagueHistory(m),
    };
  }

  /**
   * Task 80b: the visit if this member may see everything about it (photos, products, payments):
   * their own, or anyone's with "manageAllAppointments". 404 when it is not in their calendar,
   * 403 for a colleague's visit they may only look at.
   */
  async visible(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
  ): Promise<Loaded> {
    const appointment = await this.findVisible(m, userId, locationId, appointmentId);
    const own = await this.ownStaffIds(m, userId, locationId);
    if (!fullOf(m, own)(appointment.staffId)) throw forbidden();
    return appointment;
  }

  private async findVisible(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
  ): Promise<Loaded> {
    const location = await this.access.readable(m, locationId);
    const appointment = await this.prisma.appointment.findFirst({
      where: { id: appointmentId, locationId, status: { not: 'expired' } },
      include,
    });
    if (!appointment) throw notFound('Appointment');
    const visible = await this.visibleStaffIds(m, userId, locationId);
    if (visible && !visible.includes(appointment.staffId)) throw notFound('Appointment');
    if (appointment.status === 'cancelled' && !visible) {
      const own = await this.ownStaffIds(m, userId, locationId);
      if (!fullOf(m, own)(appointment.staffId)) throw notFound('Appointment');
    }
    const block = await shiftReminder(this.prisma, location, m, userId);
    if (block && localToday(+appointment.startAt, location.timezone) !== block.date)
      throw forbidden();
    return appointment;
  }

  /** Within working hours and outside time off and other bookings (5-minute grid). */
  private async assertWithinHours(
    location: Location,
    serviceId: string,
    staffId: string,
    start: number,
    excludeAppointmentId?: string,
    keepDurationMinutes?: number,
    ignoreBlocks = false,
  ): Promise<void> {
    const service = await this.prisma.service.findUniqueOrThrow({ where: { id: serviceId } });
    // A moved visit keeps its own length; a new one takes the specialist's (task 70).
    const durationMinutes =
      keepDurationMinutes ?? (await offerFor(this.prisma, staffId, service)).durationMinutes;
    const times = timesFor(start, { ...service, durationMinutes });
    await this.assertSlotFree(this.prisma, staffId, times, excludeAppointmentId);
    const free = await this.availability.staffFreeAt(
      location,
      serviceId,
      staffId,
      start,
      // Both callers validate the start. An extension keeps the original slot.
      this.availability.staffWindow(start),
      { stepMinutes: 5, excludeAppointmentId, durationMinutes: keepDurationMinutes, ignoreBlocks },
    );
    if (!free.includes(staffId)) {
      // Somebody may have booked this time since the check above: say "taken", not "closed".
      await this.assertSlotFree(this.prisma, staffId, times, excludeAppointmentId);
      throw outsideHours();
    }
  }

  private async assertSlotFree(
    tx: Prisma.TransactionClient,
    staffId: string,
    times: Times,
    excludeAppointmentId?: string,
  ): Promise<void> {
    const overlapping = await tx.appointment.count({
      where: {
        staffId,
        startAt: { lt: times.blockedUntil },
        blockedUntil: { gt: times.startAt },
        OR: [
          { status: { in: BUSY_STATUSES } },
          { status: 'held', holdExpiresAt: { gt: new Date() } },
        ],
        ...(excludeAppointmentId ? { id: { not: excludeAppointmentId } } : {}),
      },
    });
    if (overlapping > 0) throw slotTaken();
  }

  /** Keep the client active until commit. Erasure locks the card before updating visits.
   * We already hold the visit, so never wait for that lock in the reverse order. */
  private async checkBookedCustomer(
    tx: Prisma.TransactionClient,
    organizationId: string,
    customerId: string,
  ): Promise<void> {
    const [card] = await tx.$queryRaw<{ erased: boolean }[]>`
      SELECT anonymized_at IS NOT NULL AS erased FROM customer
      WHERE id = ${customerId}::uuid AND organization_id = ${organizationId}::uuid
      FOR KEY SHARE SKIP LOCKED`;
    if (!card) throw versionConflict();
    if (card.erased) throw customerAnonymized();
  }

  /**
   * «Ждут места ко мне»: the waiting client whose entry this visit answers. The entry must be for
   * this specialist or anyone, and the visit for the service, day and hours the client asked for —
   * nobody asks them again. The entry is marked in the same transaction, so two people cannot book
   * one client and an offer sent meanwhile is not overwritten.
   */
  private async takeFromWaitlist(
    tx: Prisma.TransactionClient,
    m: MembershipContext,
    userId: string,
    location: Location,
    input: CreateAppointmentInput,
    durationMinutes: number,
  ): Promise<Customer> {
    const own = await this.ownStaffIds(m, userId, location.id);
    const entry = await tx.waitlistEntry.findFirst({
      where: {
        id: input.waitlistEntryId,
        locationId: location.id,
        OR: [{ staffId: input.staffId }, { staffId: null }],
      },
    });
    // A specialist takes clients into their own column only, whatever else they may book.
    if (!entry || (own && !own.includes(input.staffId))) throw notFound('Waiting list entry');
    const { date, time } = instantToLocal(input.start, location.timezone);
    if (
      entry.serviceId !== input.serviceId ||
      entry.date.toISOString().slice(0, 10) !== date ||
      inWindow(entry, [{ start: '', time }], durationMinutes).length === 0
    ) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'WAITLIST_TIME',
        'The client waits for another service, day or hours',
      );
    }
    if (!entry.phone) {
      throw new AppException(HttpStatus.BAD_REQUEST, 'PHONE_REQUIRED', 'The client left no phone');
    }
    const taken = await tx.waitlistEntry.updateMany({
      where: { id: entry.id, status: { in: ['waiting', 'notified'] } },
      data: { status: 'booked' },
    });
    if (taken.count === 0) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'WAITLIST_CHANGED',
        'The client is no longer waiting. Reload the list',
      );
    }
    return this.customerByEmail(tx, m, userId, {
      name: entry.name,
      phone: entry.phone,
      email: entry.email,
      locale: entry.locale,
    });
  }

  private async resolveCustomer(
    tx: Prisma.TransactionClient,
    m: MembershipContext,
    userId: string,
    input: CreateAppointmentInput,
  ): Promise<Customer> {
    const { organizationId } = m;
    if (input.customerId) {
      const existing = await tx.customer.findFirst({
        where: { ...visibleCustomers(m, userId), id: input.customerId },
      });
      if (!existing) throw notFound('Customer');
      if (existing.anonymizedAt) throw customerAnonymized();
      return existing;
    }
    const contact = input.customer!;
    if (contact.email)
      return this.customerByEmail(tx, m, userId, { ...contact, email: contact.email });
    // An empty phone means "left no number", not a number that several people share.
    if (contact.phone && m.permissions.viewClientContacts) {
      await lockCustomerPhone(tx, organizationId, contact.phone);
      const matches = await tx.customer.findMany({
        where: { ...visibleCustomers(m, userId), phone: contact.phone, anonymizedAt: null },
        take: 2,
      });
      // The salon can explicitly allow a shared phone. Never pick an arbitrary card.
      if (matches.length === 1) return matches[0]!;
    }
    return tx.customer.create({ data: { organizationId, ...contact } });
  }

  private async customerByEmail(
    tx: Prisma.TransactionClient,
    m: MembershipContext,
    userId: string,
    contact: Required<NonNullable<CreateAppointmentInput['customer']>>,
  ): Promise<Customer> {
    const { organizationId } = m;
    // A booking is not a card edit. Concurrent bookings with the same new email
    // can share the winning insert without overwriting its contact details.
    const [created] = await tx.customer.createManyAndReturn({
      data: [{ organizationId, ...contact }],
      skipDuplicates: true,
    });
    if (created) return this.bans.putOnSalonsCard(tx, created);
    if (m.permissions.viewClientContacts) {
      const match = await tx.customer.findFirst({
        where: { ...visibleCustomers(m, userId), email: contact.email, anonymizedAt: null },
      });
      if (match) return this.bans.putOnSalonsCard(tx, match);
    }
    // The address belongs to a card this person may not see, and it is unique in the organization:
    // the visit gets a card of its own, without the address. Never fall back to a phone match.
    return tx.customer.create({ data: { organizationId, ...contact, email: null } });
  }

  private async scheduleClientNotifications(
    tx: Prisma.TransactionClient,
    appointment: Pick<Appointment, 'id' | 'version' | 'startAt' | 'customerId'>,
    skipConfirmation = false,
  ): Promise<void> {
    if (!appointment.customerId) return;
    if (!skipConfirmation) {
      await this.outbox.enqueue(tx, 'client_confirmation', {
        appointmentId: appointment.id,
        version: appointment.version,
      });
    }
    await this.outbox.enqueueReminder(tx, appointment);
  }

  /** Earliest completed visit per client, to mark first visits. */
  private async firstCompleted(rows: Appointment[]): Promise<Map<string, number>> {
    const ids = [
      ...new Set(rows.map((r) => r.customerId).filter((id): id is string => id !== null)),
    ];
    if (ids.length === 0) return new Map();
    const groups = await this.prisma.appointment.groupBy({
      by: ['customerId'],
      where: { customerId: { in: ids }, status: 'completed' },
      _min: { startAt: true },
    });
    return new Map(
      groups
        .filter((g) => g.customerId !== null && g._min.startAt !== null)
        .map((g) => [g.customerId!, g._min.startAt!.getTime()]),
    );
  }

  private toResponse(
    a: Loaded,
    m: MembershipContext,
    firstCompleted: Map<string, number>,
    coupons: Map<string, LoyaltyCoupon[]>,
    rights: VisitRights,
  ): AppointmentResponse {
    // A colleague's visit is only looked at: who, when and for what, nothing private or paid.
    const full = rights.full(a.staffId);
    const prices = showsPrices(m, a, rights);
    const local = instantToLocal(a.startAt.getTime(), a.location.timezone);
    const contacts = full && m.permissions.viewClientContacts;
    return {
      id: a.id,
      locationId: a.locationId,
      status: a.status,
      source: a.source,
      start: a.startAt.toISOString(),
      end: a.endAt.toISOString(),
      blockedUntil: a.blockedUntil.toISOString(),
      date: local.date,
      time: local.time,
      staff: { id: a.staff.id, displayName: a.staff.displayName },
      service: { id: a.service.id, name: a.service.name },
      customer: a.customer
        ? {
            id: a.customer.id,
            name: a.customer.name,
            phone: contacts ? a.customer.phone : null,
            email: contacts ? a.customer.email : null,
            birthdayToday:
              contacts &&
              a.customer.birthday !== null &&
              birthdayWindow(local.date, 1).has(a.customer.birthday),
          }
        : null,
      priceGrosze: prices ? a.priceGrosze : null,
      discountGrosze: prices ? a.discountGrosze : null,
      ...(prices ? promoSnapshotFields(a) : {}),
      coupons: (full ? (coupons.get(a.id) ?? []) : []).map((c) => ({
        ...visitCouponFields(c),
        discountGrosze: prices ? (c.discountGrosze ?? 0) : null,
      })),
      tierDiscount:
        full && a.tierDiscountGrosze > 0
          ? {
              name: a.tierName ?? '',
              discountPercent: a.tierDiscountPercent ?? 0,
              discountGrosze: prices ? a.tierDiscountGrosze : null,
            }
          : null,
      staffChosenByClient: a.staffChosenByClient,
      firstVisit:
        full &&
        a.customerId !== null &&
        (firstCompleted.get(a.customerId) ?? Infinity) >= a.startAt.getTime(),
      durationMinutes: a.durationMinutes,
      bufferMinutes: a.bufferMinutes,
      // A completed visit can later be corrected to no_show or cancelled. Its note stays private.
      note: full && (a.status === 'confirmed' || rights.history(a.staffId)) ? a.note : null,
      wishes: toWishes(full ? a : NO_WISHES),
      holdExpiresAt: a.holdExpiresAt?.toISOString() ?? null,
      clientConfirmedAt: a.clientConfirmedAt?.toISOString() ?? null,
      awaitingApproval: a.status === 'confirmed' && a.approvalRequestedAt !== null,
      owedGrosze: prices ? a.owedGrosze : null,
      cancelledAt: a.cancelledAt?.toISOString() ?? null,
      cancelledBy: a.cancelledBy,
      cancelReason: a.cancelReason,
      paidAt: (full && a.paidAt?.toISOString()) || null,
      paymentMethod: full && a.paidAt ? a.paymentMethod : null,
      tipGrosze: prices ? a.tipGrosze : 0,
      paymentNote:
        full && (m.role !== 'staff' || rights.mayChange(a.staffId)) ? a.paymentNote : null,
      reservedProducts: (full ? a.productReservations : []).map((r) => ({
        id: r.id,
        productId: r.productId,
        name: r.name,
        quantity: r.quantity,
        afterVisitPickup: r.afterVisitPickup,
      })),
      version: a.version,
      createdAt: a.createdAt.toISOString(),
    };
  }
}

/** Own visits with "changeOwnAppointments", others' with "manageAllAppointments"; own = null: all. */
function mayChangeOf(m: MembershipContext, own: string[] | null): (staffId: string) => boolean {
  return (staffId) =>
    own === null || own.includes(staffId)
      ? m.permissions.changeOwnAppointments
      : m.permissions.manageAllAppointments;
}

const NO_WISHES = { wishMood: null, wishDrink: null, wishNote: null };

/** What a member may do with a specialist's visit: change it, and see everything about it. */
interface VisitRights {
  mayChange: (staffId: string) => boolean;
  full: (staffId: string) => boolean;
  history: (staffId: string) => boolean;
}

/** Everything about own visits; about others' with "manageAllAppointments"; own = null: all. */
function fullOf(m: MembershipContext, own: string[] | null): VisitRights['full'] {
  return (staffId) => own === null || own.includes(staffId) || m.permissions.manageAllAppointments;
}

/**
 * Whether the visit's price and discounts are shown. Reception sees them to take the payment (not
 * the earnings: no reports for it). D-02 (owner 08.12.2026): a specialist takes the payment of a
 * visit that took place ("came") when they may change it, so they see what the client pays then.
 */
function showsPrices(
  m: MembershipContext,
  a: { status: string; staffId: string },
  rights: Pick<VisitRights, 'full' | 'mayChange'>,
): boolean {
  return (
    rights.full(a.staffId) &&
    (m.permissions.viewOwnEarnings ||
      m.permissions.frontDesk ||
      (a.status === 'completed' && rights.mayChange(a.staffId)))
  );
}

function toHistory(
  e: AppointmentEvent,
  prices: boolean,
): AppointmentDetailResponse['history'][number] {
  return {
    type: e.type,
    actor: e.actor,
    at: e.createdAt.toISOString(),
    data: prices ? e.data : historyWithoutPrices(e),
  };
}

// A payment can contain the entire checkout, and even plain "from"/"to" can be tip or discount amounts.
function historyWithoutPrices({ type, data }: AppointmentEvent) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  switch (type) {
    case 'created':
    case 'rescheduled':
    case 'cancelled':
    case 'payment_method':
      return data;
    case 'coupon_applied':
    case 'coupon_removed':
      return { couponId: data.couponId, code: data.code, name: data.name };
    case 'tier_discount_applied':
    case 'tier_discount_removed':
      return { name: data.name, discountPercent: data.discountPercent };
    case 'confirmed':
      return {
        source: data.source,
        awaitingApproval: data.awaitingApproval,
        payNotice: data.payNotice,
      };
    case 'completed':
    case 'no_show':
      return {
        automatic: data.automatic,
        from: data.from,
        to: data.to,
        couponsReturned: data.couponsReturned,
      };
    default:
      return null;
  }
}

function toCouponVisit(a: Loaded, version: number): CouponVisit {
  return {
    id: a.id,
    organizationId: a.location.organizationId,
    currency: a.location.currency,
    serviceId: a.serviceId,
    customerId: a.customerId,
    priceGrosze: a.priceGrosze,
    promoDiscountGrosze: a.promoDiscountGrosze,
    replacedHappyHourPercent: a.replacedHappyHourPercent,
    tierDiscountGrosze: a.tierDiscountGrosze,
    tierName: a.tierName,
    tierDiscountPercent: a.tierDiscountPercent,
    version,
  };
}

/** Coupons change only on a booked or "came" visit that is not paid, at the version the caller read. */
function assertCouponsChangeable(a: Loaded, version: number): void {
  if (!['confirmed', 'completed'].includes(a.status) || a.paidAt !== null) {
    throw visitNotChangeable();
  }
  if (a.version !== version) throw versionConflict();
}
