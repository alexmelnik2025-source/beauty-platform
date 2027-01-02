import { applyPromo } from '../booking/visit-promo';
import type { PromoRequest } from '../booking/promo.schemas';
import { locationWithMenu } from '../organizations/location-drinks';
import type { VisitWishesInput } from '../booking/visit-wishes';
import { randomInt } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { loginCodeAttempt } from '../auth/code-login.service';
import { DeliveryTimeout, notFound } from '../common/app-exception';
import { hashToken } from '../common/crypto';
import { RateLimiterService } from '../common/rate-limiter.service';
import type {
  AppointmentStatus,
  ClientType,
  LoyaltyCoupon,
  Person,
  Prisma,
} from '../generated/prisma/client';
import { MailService } from '../mail/mail.service';
import { addsSalesTax, ratePercent, sumTax } from '../reports/sales-tax';
import { PrismaService } from '../prisma/prisma.service';
import type { ClientRescheduleInput } from '../booking/booking.schemas';
import { AppointmentWriter } from '../booking/appointment-writer';
import { VisitPhotosService } from '../booking/visit-photos.service';
import type { VisitPhotoListResponse } from '../booking/visit-photos.responses';
import { PublicBookingService, tooLate } from '../booking/public-booking.service';
import type { VisitCouponsResponse } from '../booking/booking.responses';
import { LoyaltyLedger } from '../loyalty/loyalty-ledger';
import { VisitCoupons } from '../loyalty/visit-coupons';
import { ReviewsService } from '../reviews/reviews.service';
import { createClientSession } from './client-session';
import type {
  ClientAppointmentResponse,
  ClientContactResponse,
  ClientVisitSummaryResponse,
  PersonResponse,
} from './client.responses';
import { renderClientCodeEmail } from './client-templates';
import type {
  ClientApplyCouponInput,
  ListClientAppointmentsInput,
  RequestClientCodeInput,
  UpdatePersonInput,
  VerifyClientCodeInput,
} from './client.schemas';

const MINUTE_MS = 60_000;
const CODE_MINUTES = 10;
const PAST_LIMIT = 50;

/** Statuses a client sees in "My visits" (never holds that were not confirmed). */
const VISIBLE: AppointmentStatus[] = ['confirmed', 'cancelled', 'completed', 'no_show'];

export type { ClientAppointmentResponse, PersonResponse } from './client.responses';

export interface ClientSessionIssued {
  person: PersonResponse;
  token: string;
  expiresAt: Date;
}

export interface ClientAuth {
  personId: string;
  sessionId: string;
  email: string;
  /**
   * How this session was opened: "mobile" by the client app (token in the body, sent as a Bearer
   * header), "web" by the website (httpOnly cookie). Only "mobile" sessions book visits that earn
   * loyalty (owner's rule 30.11.2026).
   */
  clientType: ClientType;
}

const include = {
  location: locationWithMenu,
  service: true,
  staff: true,
} satisfies Prisma.AppointmentInclude;

type LoadedAppointment = Prisma.AppointmentGetPayload<{ include: typeof include }>;

/**
 * "My visits": a client signs in with a one-time email code and sees their
 * appointments in every salon where they booked with that email.
 */
@Injectable()
export class ClientService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly limiter: RateLimiterService,
    private readonly booking: PublicBookingService,
    private readonly visitCoupons: VisitCoupons,
    private readonly ledger: LoyaltyLedger,
    private readonly writer: AppointmentWriter,
    private readonly visitPhotos: VisitPhotosService,
    private readonly reviews: ReviewsService,
  ) {}

  // ── Sign-in ───────────────────────────────────────────

  /** Always answers the same way, so nobody learns whether an address has visits. */
  async requestCode(input: RequestClientCodeInput): Promise<{ codeExpiresAt: string }> {
    this.limiter.hit(`client-code:email:${input.email}`, 5, 60 * MINUTE_MS);
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const expiresAt = new Date(Date.now() + CODE_MINUTES * MINUTE_MS);
    const codeHash = this.codeHash(input.email, code);
    // A new code replaces the previous one.
    const replaced = await this.prisma.$transaction(async (tx) => {
      // Locked so that a wrong guess counted right now is not lost if this code is taken back.
      await tx.$queryRaw`SELECT id FROM client_login_code WHERE email = ${input.email} FOR UPDATE`;
      const before = await tx.clientLoginCode.findMany({ where: { email: input.email } });
      await tx.clientLoginCode.upsert({
        where: { email: input.email },
        create: { email: input.email, codeHash, expiresAt },
        update: { codeHash, expiresAt, attempts: 0, createdAt: new Date() },
      });
      return before;
    });
    const { subject, text } = renderClientCodeEmail(input.locale, code);
    try {
      await this.mail.sendCode({ to: input.email, subject, text, lang: input.locale });
    } catch (error) {
      // No answer in time: the letter may still come, so its code stays the only valid one.
      if (error instanceof DeliveryTimeout) throw error;
      // A refused code gives way to the previous one, unless a newer code came meanwhile.
      await this.prisma
        .$transaction(async (tx) => {
          const { count } = await tx.clientLoginCode.deleteMany({
            where: { email: input.email, codeHash },
          });
          if (count === 1) {
            await tx.clientLoginCode.createMany({ data: replaced, skipDuplicates: true });
          }
        })
        .catch(() => undefined);
      throw error;
    }
    return { codeExpiresAt: expiresAt.toISOString() };
  }

  async verifyCode(
    input: VerifyClientCodeInput,
    userAgent: string | null,
  ): Promise<ClientSessionIssued> {
    const useCode = await this.checkCode(input.email, input.code);
    const session = await this.prisma.$transaction(async (tx) => {
      await useCode(tx);
      return createClientSession(tx, {
        email: input.email,
        locale: input.locale,
        clientType: input.clientType,
        userAgent,
      });
    });
    return {
      person: this.toPerson(session.person),
      token: session.token,
      expiresAt: session.expiresAt,
    };
  }

  /**
   * Throws when it is not the last code sent to this address; a wrong guess is counted at once.
   * The result uses the code up, in the transaction of what it confirms.
   */
  async checkCode(
    email: string,
    code: string,
  ): Promise<(tx: Prisma.TransactionClient) => Promise<void>> {
    const stored = await this.prisma.clientLoginCode.findUnique({ where: { email } });
    const attempt = loginCodeAttempt(stored);
    if (attempt.issuance.codeHash !== this.codeHash(email, code)) {
      const [updated] = await this.prisma.clientLoginCode.updateManyAndReturn({
        where: attempt.active(),
        data: { attempts: { increment: 1 } },
        select: { attempts: true },
      });
      if (!updated) {
        throw attempt.conflict(
          await this.prisma.clientLoginCode.findUnique({ where: attempt.issuance }),
        );
      }
      throw attempt.wrong(updated.attempts);
    }
    return async (tx) => {
      // The code is single use, even when two requests race with it.
      const used = await tx.clientLoginCode.deleteMany({ where: attempt.active() });
      if (used.count !== 1) {
        throw attempt.conflict(await tx.clientLoginCode.findUnique({ where: attempt.issuance }));
      }
    };
  }

  /** Resolves a session token; null when unknown or expired. */
  async authenticate(token: string): Promise<ClientAuth | null> {
    const session = await this.prisma.clientSession.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { person: true },
    });
    if (!session || session.expiresAt.getTime() <= Date.now()) return null;
    // Touch at most once an hour to keep reads cheap.
    if (Date.now() - session.lastUsedAt.getTime() > 60 * MINUTE_MS) {
      const touched = await this.prisma.clientSession.updateMany({
        where: { id: session.id },
        data: { lastUsedAt: new Date() },
      });
      // Sign-out can delete the session between the read and the hourly touch.
      if (!touched.count || session.expiresAt.getTime() <= Date.now()) return null;
    }
    return {
      personId: session.personId,
      sessionId: session.id,
      email: session.person.email,
      clientType: session.clientType,
    };
  }

  async signOut(auth: ClientAuth): Promise<void> {
    await this.prisma.clientSession.deleteMany({ where: { id: auth.sessionId } });
  }

  async me(auth: ClientAuth): Promise<PersonResponse> {
    return this.toPerson(
      await this.prisma.person.findUniqueOrThrow({ where: { id: auth.personId } }),
    );
  }

  /** The account was deleted after the request was let in. */
  async isGone({ personId }: ClientAuth): Promise<boolean> {
    return (await this.prisma.person.count({ where: { id: personId } })) === 0;
  }

  /** Task 180d: the booking form of a signed-in client fills itself in. */
  async contact(auth: ClientAuth): Promise<ClientContactResponse> {
    const card = await this.prisma.customer.findFirst({
      where: { email: auth.email, anonymizedAt: null },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      select: { name: true, phone: true },
    });
    return { email: auth.email, name: card?.name ?? null, phone: card?.phone ?? null };
  }

  async updateMe(auth: ClientAuth, input: UpdatePersonInput): Promise<PersonResponse> {
    const { birthday } = input;
    const person = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.person.update({
        where: { id: auth.personId },
        data: {
          ...(input.locale ? { locale: input.locale } : {}),
          ...(input.receiveVisitSummary !== undefined
            ? { receiveVisitSummary: input.receiveVisitSummary }
            : {}),
          ...(birthday !== undefined ? { birthday } : {}),
        },
      });
      if (birthday !== undefined) {
        // "Mój dzień urodzin": the salons keep the birthday on their own card of the client, so
        // the client's date goes to every card with this email (erased cards stay empty). The
        // version moves on, so a salon's form opened before this is asked to reload;
        // `updated_at` stays: it tells which card's name and phone are the latest (`contact`).
        await tx.$executeRaw`
          UPDATE customer SET birthday = ${birthday}, version = version + 1
          WHERE email = ${auth.email} AND anonymized_at IS NULL
            AND birthday IS DISTINCT FROM ${birthday}`;
      }
      return saved;
    });
    return this.toPerson(person);
  }

  // ── Visits ────────────────────────────────────────────

  async list(
    auth: ClientAuth,
    query: ListClientAppointmentsInput,
  ): Promise<{ items: ClientAppointmentResponse[] }> {
    const now = new Date();
    const mine = this.mineWhere(auth);
    const items =
      query.scope === 'upcoming'
        ? await this.prisma.appointment.findMany({
            where: { ...mine, status: 'confirmed', endAt: { gt: now } },
            include,
            orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
          })
        : await this.prisma.appointment.findMany({
            where: {
              ...mine,
              status: { in: VISIBLE },
              NOT: { status: 'confirmed', endAt: { gt: now } },
            },
            include,
            orderBy: [{ startAt: 'desc' }, { id: 'desc' }],
            take: PAST_LIMIT,
          });
    const [coupons, toRate] = await Promise.all([
      this.visitCoupons.usedOn(this.prisma, items),
      this.reviews.toRate(items, now),
    ]);
    return {
      items: await Promise.all(
        items.map(async (a) => ({
          ...this.toClient(a, coupons.get(a.id) ?? [], toRate.has(a.id)),
          ...(await this.booking.plusTax(a)),
        })),
      ),
    };
  }

  /**
   * Task 292: how many visits took place, in how many salons, since when, and what the paid
   * visits cost — the same rule as "Zapłacono" in the salon's client card (price minus discount,
   * cancelled visits left out), per currency.
   */
  async summary(auth: ClientAuth): Promise<ClientVisitSummaryResponse> {
    const mine = this.mineWhere(auth);
    const [done, paid] = await Promise.all([
      this.prisma.appointment.groupBy({
        by: ['locationId'],
        where: { ...mine, status: 'completed' },
        _count: { _all: true },
        _min: { startAt: true },
      }),
      this.prisma.appointment.groupBy({
        by: ['locationId'],
        where: { ...mine, paidAt: { not: null }, status: { not: 'cancelled' } },
        _sum: { priceGrosze: true, discountGrosze: true },
        _count: { _all: true },
      }),
    ]);
    const locations = await this.prisma.location.findMany({
      where: { id: { in: paid.map((p) => p.locationId) } },
      select: { id: true, currency: true },
    });
    const currencyOf = new Map(locations.map((l) => [l.id, l.currency]));
    const totals = new Map<string, { amountGrosze: number; visits: number }>();
    for (const row of paid) {
      const currency = currencyOf.get(row.locationId) ?? 'PLN';
      const sum = totals.get(currency) ?? { amountGrosze: 0, visits: 0 };
      totals.set(currency, {
        amountGrosze:
          sum.amountGrosze + (row._sum.priceGrosze ?? 0) - (row._sum.discountGrosze ?? 0),
        visits: sum.visits + row._count._all,
      });
    }
    const first = done
      .map((row) => row._min.startAt)
      .filter((d): d is Date => d !== null)
      .sort((a, b) => a.getTime() - b.getTime())[0];
    return {
      completed: done.reduce((sum, row) => sum + row._count._all, 0),
      salons: done.length,
      firstVisitAt: first?.toISOString() ?? null,
      spent: [...totals]
        .map(([currency, sum]) => ({ currency, ...sum }))
        .sort((a, b) => b.amountGrosze - a.amountGrosze),
    };
  }

  async get(auth: ClientAuth, id: string): Promise<ClientAppointmentResponse> {
    const a = await this.mine(auth, id);
    const [coupons, toRate] = await Promise.all([
      this.visitCoupons.usedOn(this.prisma, [a]),
      this.reviews.toRate([a]),
    ]);
    return {
      ...this.toClient(a, coupons.get(a.id) ?? [], toRate.has(a.id)),
      ...(await this.booking.plusTax(a)),
      ...(a.status === 'confirmed' && !a.reservedBonusGrosze && a.startAt.getTime() > Date.now()
        ? { availableBonusGrosze: await this.ledger.availableForVisit(this.prisma, a) }
        : {}),
      ...(a.status === 'completed' && a.paidAt ? { payment: await this.payment(auth, a) } : {}),
      ...(a.status === 'completed' && a.paidAt && addsSalesTax(a.location)
        ? { receipt: await this.receipt(a) }
        : {}),
    };
  }

  /** What was paid for the visit, line by line. Salons in the USA: their prices are without tax. */
  private async receipt(
    a: LoadedAppointment,
  ): Promise<NonNullable<ClientAppointmentResponse['receipt']>> {
    const products = await this.prisma.productSale.findMany({
      where: { appointmentId: a.id },
      select: { name: true, quantity: true, unitPriceGrosze: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    // Services added at checkout are in the price of the visit.
    const extras = (a.checkoutServices ?? []) as { name: string; priceGrosze: number }[];
    const ownPrice = extras.reduce((rest, s) => rest - s.priceGrosze, a.priceGrosze);
    const items = [
      { name: a.service.name, quantity: 1, amountGrosze: ownPrice },
      ...extras.map((s) => ({ name: s.name, quantity: 1, amountGrosze: s.priceGrosze })),
      ...products.map((p) => ({
        name: p.name,
        quantity: p.quantity,
        amountGrosze: p.quantity * p.unitPriceGrosze,
      })),
    ];
    const bonusGrosze = a.bonusServiceGrosze + a.bonusProductGrosze;
    const subtotalGrosze = items.reduce(
      (sum, item) => sum + item.amountGrosze,
      -a.discountGrosze - bonusGrosze,
    );
    return {
      items,
      discountGrosze: a.discountGrosze,
      bonusGrosze,
      subtotalGrosze,
      servicePercent: ratePercent(a.serviceTaxRate ?? 0),
      productPercent: ratePercent(a.productTaxRate ?? 0),
      serviceTaxGrosze: a.serviceTaxGrosze,
      productTaxGrosze: a.productTaxGrosze,
      tipGrosze: a.tipGrosze,
      totalGrosze: subtotalGrosze + sumTax(a) + a.tipGrosze,
      method: a.checkoutMethod ?? a.paymentMethod,
    };
  }

  /** "Wallet": what bonuses and my vouchers paid for the visit, and what came back as bonuses. */
  private async payment(
    auth: ClientAuth,
    a: LoadedAppointment,
  ): Promise<NonNullable<ClientAppointmentResponse['payment']>> {
    const [earned, uses] = await Promise.all([
      this.prisma.loyaltyTransaction.aggregate({
        where: { appointmentId: a.id, type: 'earn', reversedBy: null },
        _sum: { points: true },
      }),
      this.prisma.giftVoucherUse.findMany({
        where: { appointmentId: a.id, undoneAt: null },
        select: {
          voucherId: true,
          amountGrosze: true,
          voucher: { select: { balanceGrosze: true, personId: true } },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
    ]);
    const vouchers = new Map<string, { amountGrosze: number; balanceGrosze: number }>();
    let otherVouchersGrosze = 0;
    for (const use of uses) {
      if (use.voucher.personId !== auth.personId) {
        otherVouchersGrosze += use.amountGrosze;
        continue;
      }
      const before = vouchers.get(use.voucherId)?.amountGrosze ?? 0;
      vouchers.set(use.voucherId, {
        amountGrosze: before + use.amountGrosze,
        balanceGrosze: use.voucher.balanceGrosze,
      });
    }
    return {
      bonusGrosze: a.bonusServiceGrosze + a.bonusProductGrosze,
      earnedBonusGrosze: earned._sum.points ?? 0,
      vouchers: [...vouchers].map(([id, sums]) => ({ id, ...sums })),
      ...(otherVouchersGrosze ? { otherVouchersGrosze } : {}),
    };
  }

  async reserveBonus(auth: ClientAuth, id: string, amount: number) {
    const visit = await this.mine(auth, id);
    await this.prisma.$transaction(async (tx) => {
      const upcoming = {
        id,
        customerId: visit.customerId,
        status: 'confirmed',
        startAt: { gt: new Date() },
      } as const;
      const changed = await tx.appointment.updateMany({
        where: {
          ...upcoming,
          version: visit.version,
          reservedBonusGrosze: { not: amount },
        },
        data: { version: { increment: 1 } },
      });
      if (changed.count) return this.ledger.reserve(tx, visit, amount);

      // A retry may have read the visit before the first reservation committed.
      // Keep the salon's version valid if the requested amount is already held.
      const reserved = await tx.appointment.findFirst({
        where: { ...upcoming, reservedBonusGrosze: amount },
        select: { id: true },
      });
      if (!reserved) throw tooLate();
    });
    return this.get(auth, id);
  }

  async usePromo(auth: ClientAuth, id: string, input: PromoRequest) {
    const visit = await this.changeable(auth, id);
    await this.prisma.$transaction(async (tx) => {
      const price = await applyPromo(tx, visit, input);
      if (price) await this.ledger.repriceReservation(tx, visit, price);
    });
    return this.get(auth, id);
  }

  async coupons(auth: ClientAuth, id: string): Promise<VisitCouponsResponse> {
    const a = await this.mine(auth, id);
    return this.visitCoupons.overview(this.prisma, couponVisit(a), true);
  }

  /**
   * The client picks a coupon for an upcoming visit, until the salon's deadline for changes
   * (like moving or cancelling). The salon's rules are checked on the server.
   */
  async applyCoupon(
    auth: ClientAuth,
    id: string,
    input: ClientApplyCouponInput,
  ): Promise<ClientAppointmentResponse> {
    const a = await this.changeable(auth, id);
    await this.prisma.$transaction(async (tx) => {
      const visit = couponVisit(a);
      const coupon = await this.visitCoupons.findForVisit(tx, visit, input);
      const rules = await this.visitCoupons.rules(tx, visit.organizationId);
      const discountGrosze = await this.visitCoupons.apply(tx, visit, coupon, rules);
      await this.writer.event(tx, a.id, 'coupon_applied', 'customer', null, {
        couponId: coupon.id,
        code: coupon.code,
        name: coupon.name,
        discountGrosze,
      });
    });
    return this.get(auth, id);
  }

  /** The client takes a coupon off an upcoming visit (until the deadline); it can be used again. */
  async removeCoupon(
    auth: ClientAuth,
    id: string,
    couponId: string,
  ): Promise<ClientAppointmentResponse> {
    const a = await this.changeable(auth, id);
    await this.prisma.$transaction(async (tx) => {
      const coupon = await this.visitCoupons.remove(tx, couponVisit(a), couponId);
      await this.writer.event(tx, a.id, 'coupon_removed', 'customer', null, {
        couponId: coupon.id,
        code: coupon.code,
        name: coupon.name,
      });
    });
    return this.get(auth, id);
  }

  async cancel(
    auth: ClientAuth,
    id: string,
    reason: string | undefined,
  ): Promise<ClientAppointmentResponse> {
    await this.booking.cancelAsClient(await this.mine(auth, id), reason);
    return this.get(auth, id);
  }

  async reschedule(
    auth: ClientAuth,
    id: string,
    input: ClientRescheduleInput,
  ): Promise<ClientAppointmentResponse> {
    await this.booking.rescheduleAsClient(await this.mine(auth, id), input);
    return this.get(auth, id);
  }

  /** Task 80: the client changes the wishes for an upcoming visit. */
  async updateWishes(
    auth: ClientAuth,
    id: string,
    input: VisitWishesInput,
  ): Promise<ClientAppointmentResponse> {
    await this.booking.updateWishes(await this.mine(auth, id), input);
    return this.get(auth, id);
  }

  // ── Helpers ───────────────────────────────────────────

  /** Task 80j: the example photos of one of my visits ("Pokaż, co chcesz"). */
  async photos(auth: ClientAuth, id: string): Promise<VisitPhotoListResponse> {
    return this.visitPhotos.listForVisit(await this.mine(auth, id));
  }

  /** Task 80j: removes one of my photos from my visit, until the visit starts. */
  async removePhoto(auth: ClientAuth, id: string, photoId: string): Promise<void> {
    await this.visitPhotos.removeFromVisit(await this.mine(auth, id), photoId);
  }

  /** Check the live card in the appointment query itself, so erasure cannot leave stale IDs. */
  private mineWhere(auth: ClientAuth): Prisma.AppointmentWhereInput {
    return { customer: { email: auth.email, anonymizedAt: null } };
  }

  /** Task Q3: one of my visits for "Produkty do odbioru" in the client app (else 404). */
  myVisit(auth: ClientAuth, id: string): Promise<LoadedAppointment> {
    return this.mine(auth, id);
  }

  /** Someone else's appointment looks exactly like a missing one. */
  private async mine(auth: ClientAuth, id: string): Promise<LoadedAppointment> {
    const appointment = await this.prisma.appointment.findFirst({
      where: { id, ...this.mineWhere(auth), status: { in: VISIBLE } },
      include,
    });
    if (!appointment) throw notFound('Appointment');
    return appointment;
  }

  /** An upcoming visit the client may still change (the salon's deadline), else 409 TOO_LATE_TO_CHANGE. */
  private async changeable(auth: ClientAuth, id: string): Promise<LoadedAppointment> {
    const a = await this.mine(auth, id);
    if (!this.booking.toPublic(a).canChange) throw tooLate();
    return a;
  }

  private toClient(
    a: LoadedAppointment,
    coupons: LoyaltyCoupon[],
    canRate: boolean,
  ): ClientAppointmentResponse {
    const bookable = a.location.onlineBookingEnabled && a.service.active;
    return {
      ...this.booking.toPublic(a),
      canRate,
      reservedBonusGrosze: a.reservedBonusGrosze,
      paidBonusGrosze: a.bonusServiceGrosze + a.bonusProductGrosze,
      coupons: coupons.map((c) => ({
        id: c.id,
        code: c.code,
        name: c.name,
        discountGrosze: c.discountGrosze ?? 0,
      })),
      bookAgain: bookable
        ? {
            slug: a.location.slug,
            serviceId: a.service.id,
            staffId: a.staff.active ? a.staff.id : null,
          }
        : null,
    };
  }

  private toPerson(person: Person): PersonResponse {
    return {
      id: person.id,
      email: person.email,
      locale: person.locale,
      receiveVisitSummary: person.receiveVisitSummary,
      birthday: person.birthday,
    };
  }

  private codeHash(email: string, code: string): string {
    return hashToken(`client:${email}:${code}`);
  }
}

function couponVisit(a: LoadedAppointment) {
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
    version: a.version,
  };
}
