import { linkedBusy } from '../scheduling/linked-calendar';
import { channelOpen, publicationAllowed } from '../common/platform-access';
import { promoFields, quotePromo, recheckMovedPromo, promoSnapshotFields } from './visit-promo';
import { plusTax } from '../reports/sales-tax';
import type { PromoRequest } from './promo.schemas';
import { locationWithMenu, type MenuRow } from '../organizations/location-drinks';
import { randomInt } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import { createClientSession, keepAccount, type NewClientSession } from '../client/client-session';
import { AppException, DeliveryTimeout, notFound } from '../common/app-exception';
import { generateToken, hashToken } from '../common/crypto';
import { RateLimiterService } from '../common/rate-limiter.service';
import {
  Prisma,
  type Appointment,
  type Locale,
  type Location,
  type Service,
  type VerificationCode,
} from '../generated/prisma/client';
import { BookingBansService } from '../cancellation-guard/booking-bans.service';
import {
  CancellationGuardService,
  sameDayMoveNotice,
} from '../cancellation-guard/cancellation-guard.service';
import { LoyaltyLedger } from '../loyalty/loyalty-ledger';
import { VisitCoupons } from '../loyalty/visit-coupons';
import { HappyHoursService } from '../scheduling/happy-hours';
import { PUBLIC_PHOTO, SHOWN_WORK } from '../invib/visible';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { refundVisitVouchers } from '../vouchers/voucher-refund';
import { SmsService } from '../sms/sms.service';
import { AvailabilityService } from '../scheduling/availability.service';
import { instantToLocal } from '../scheduling/time';
import { sameText } from '../common/same-text';
import { inWindow } from '../waitlist/waitlist-rules';
import { AppointmentWriter, lockStaff, slotTaken, timesFor } from './appointment-writer';
import { BookingFunnelService } from './booking-funnel.service';
import { manageLinkExpiry } from './manage-link';
import { renderCodeEmail, renderCodeSms } from './booking-templates';
import type {
  ClientRescheduleInput,
  ConfirmInput,
  CreateHoldInput,
  SendCodeInput,
  SignedInConfirmInput,
} from './booking.schemas';
import { OutboxService } from './outbox.service';
import type {
  HoldExtendedResponse,
  HoldResponse,
  PublicAppointmentResponse,
} from './public-booking.responses';
import { acceptedWishes, toWishes, wishQuestions, type VisitWishesInput } from './visit-wishes';
import { offerFor } from '../scheduling/staff-prices';
import { moveChosenToVisit, putAsideChosen, type ChosenProductResult } from '../shop/put-aside';

export const HOLD_MINUTES = 10;
/** More time for a client who needs it (WCAG 2.2.1): each time HOLD_MINUTES from now. */
export const MAX_HOLD_EXTENSIONS = 10;
const MAX_CODE_SENDS = 3;
const MAX_CODE_ATTEMPTS = 5;
const MINUTE_MS = 60_000;
/** Version of the booking terms text the client accepts. Change it when the text changes. */
export const BOOKING_TERMS_VERSION = '2026-10-draft';

type OnWaitlistHold = (tx: Prisma.TransactionClient, hold: Appointment) => Promise<void>;

interface HoldContact {
  name: string;
  phone: string;
  email: string;
  locale: Locale;
  marketingConsent: boolean;
  ip: string | null;
  /** Which contact the code confirmed. Older holds without it used email. */
  codeChannel?: 'email' | 'sms';
}

export type { HoldResponse, PublicAppointmentResponse } from './public-booking.responses';

/** An appointment with what client-facing responses and checks need. */
export type ClientAppointment = Appointment & {
  location: Location;
  service: { id: string; name: string };
  staff: { id: string; displayName: string };
};

const holdExpired = (): AppException =>
  new AppException(
    HttpStatus.GONE,
    'HOLD_EXPIRED',
    'The 10 minutes to confirm have passed. Choose the time again',
  );

/**
 * The same time taken again and again instead of extended. An app that does not know the detail
 * shows its usual "this time is taken, choose another one".
 */
const heldTooLong = (): AppException =>
  new AppException(HttpStatus.CONFLICT, 'SLOT_TAKEN', 'This time cannot be held any longer', [
    { path: 'releaseHoldToken', message: 'HOLD_NOT_EXTENDABLE' },
  ]);

const tooManyAttempts = (): AppException =>
  new AppException(
    HttpStatus.TOO_MANY_REQUESTS,
    'TOO_MANY_ATTEMPTS',
    'Too many wrong codes. Request a new one',
  );

export const tooLate = (): AppException =>
  new AppException(
    HttpStatus.CONFLICT,
    'TOO_LATE_TO_CHANGE',
    'It is too late to change this appointment online. Please call the salon',
  );

/**
 * Booking by clients without an account:
 * hold a slot (10 min) → email code → confirm → manage via a secret link.
 */
@Injectable()
export class PublicBookingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly availability: AvailabilityService,
    private readonly writer: AppointmentWriter,
    private readonly outbox: OutboxService,
    private readonly mail: MailService,
    private readonly sms: SmsService,
    private readonly limiter: RateLimiterService,
    private readonly visitCoupons: VisitCoupons,
    private readonly ledger: LoyaltyLedger,
    private readonly happyHours: HappyHoursService,
    private readonly guard: CancellationGuardService,
    private readonly bans: BookingBansService,
    private readonly funnel: BookingFunnelService,
  ) {}

  async findBookable(slug: string): Promise<Location> {
    const location = await this.prisma.location.findUnique({
      where: { slug: slug.toLowerCase(), ...channelOpen('booking') },
    });
    if (!location || !location.onlineBookingEnabled) throw notFound('Salon');
    return location;
  }

  // ── 1. Hold ───────────────────────────────────────────

  async createHold(slug: string, input: CreateHoldInput, ip: string): Promise<HoldResponse> {
    const location = await this.findBookable(slug);
    // Keep the old slot until the replacement in the same salon is actually written.
    const previous = input.releaseHoldToken
      ? await this.prisma.appointment.findFirst({
          where: {
            locationId: location.id,
            holdTokenHash: hashToken(input.releaseHoldToken),
            status: 'held',
            holdExpiresAt: { gt: new Date() },
          },
          select: { id: true },
        })
      : null;
    // Task 607: a change of time takes no extra slot.
    if (previous) this.limiter.hit(`hold:repick:ip:${ip}`, 60, HOLD_MINUTES * MINUTE_MS);
    else this.limiter.hit(`hold:ip:${ip}`, 5, HOLD_MINUTES * MINUTE_MS);

    const service = await this.prisma.service.findFirst({
      where: { id: input.serviceId, locationId: location.id, active: true },
    });
    if (!service) throw notFound('Service');

    const window = this.availability.publicWindow(location, Date.now());
    const free = await this.availability.staffFreeAt(
      location,
      service.id,
      input.staffId,
      input.start,
      window,
      { staffIds: input.staffIds, excludeAppointmentId: previous?.id },
    );
    const event = {
      locationId: location.id,
      attemptId: input.attemptId,
      previousHoldId: previous?.id,
      channel: input.channel,
    };
    if (free.length === 0) {
      this.funnel.lost(event);
      throw slotTaken();
    }

    const candidates = await this.leastBusyFirst(free, location, input.start, previous?.id);
    // Task Q2: a specialist's QR code counts only for a specialist of this salon.
    const channelStaffId =
      input.channel === 'qr' &&
      input.channelStaffId &&
      (await this.isStaffOf(location.id, input.channelStaffId))
        ? input.channelStaffId
        : undefined;
    const holdToken = generateToken();
    const expiresAt = new Date(Date.now() + HOLD_MINUTES * MINUTE_MS);

    // "Any staff member": try the least busy one, then the next if someone was faster.
    let refusal = slotTaken();
    for (const staffId of candidates) {
      try {
        const { hold, times, price } = await this.placeHold(
          location,
          service,
          staffId,
          input.start,
          {
            previousId: previous?.id,
            expiresAt,
            holdTokenHash: hashToken(holdToken),
            staffChosenByClient: input.staffId !== undefined,
            channel: input.channel,
            channelStaffId,
          },
        );
        this.funnel.held({ ...event, holdId: hold.id });
        const local = instantToLocal(input.start, location.timezone);
        return {
          holdId: hold.id,
          holdToken,
          expiresAt: expiresAt.toISOString(),
          start: times.startAt.toISOString(),
          end: times.endAt.toISOString(),
          date: local.date,
          time: local.time,
          staffId,
          staffName: hold.staff.displayName,
          serviceName: service.name,
          ...price,
          changeableUntil: new Date(this.changeableUntil(hold, location)).toISOString(),
          currency: location.currency,
        };
      } catch (error) {
        if (error instanceof AppException && error.code === 'SLOT_TAKEN') {
          if (error.details) refusal = error;
          continue;
        }
        throw error;
      }
    }
    // With details it is the client's own time, held for too long: nobody took it.
    if (!refusal.details) this.funnel.lost(event);
    throw refusal;
  }

  /**
   * Task 164: holds `start` for a client from the waiting list (no browser, no code): the hold
   * carries the client's contact and lasts at most until the visit starts. Register the offer
   * in the same transaction. Returns null when nobody is free any more.
   */
  async holdForWaitlist(
    location: Location,
    input: { serviceId: string; staffId?: string; staffIds: string[]; start: number },
    contact: { name: string; email: string; phone: string | null; locale: Locale },
    minutes: number,
    onHeld: OnWaitlistHold,
  ): Promise<{ id: string } | null> {
    const service = await this.prisma.service.findFirst({
      where: { id: input.serviceId, locationId: location.id, active: true },
    });
    if (!service) return null;
    const window = this.availability.publicWindow(location, Date.now());
    const free = await this.availability.staffFreeAt(
      location,
      service.id,
      input.staffId,
      input.start,
      window,
      { staffIds: input.staffIds },
    );
    const holdContact: HoldContact = {
      name: contact.name,
      email: contact.email,
      phone: contact.phone ?? '',
      locale: contact.locale,
      marketingConsent: false,
      ip: null,
      codeChannel: 'email',
    };
    for (const staffId of await this.leastBusyFirst(free, location, input.start)) {
      try {
        const { hold } = await this.placeHold(location, service, staffId, input.start, {
          expiresAt: new Date(Math.min(input.start, Date.now() + minutes * MINUTE_MS)),
          onHeld,
          // Nobody has this token: the offer is taken through the waiting list's link.
          holdTokenHash: hashToken(generateToken()),
          staffChosenByClient: input.staffId !== undefined,
          holdContact,
          locale: contact.locale,
        });
        return { id: hold.id };
      } catch (error) {
        // A platform stop during the sweep must not interrupt other salons.
        if (error instanceof AppException && error.code === 'NOT_FOUND') return null;
        if (error instanceof AppException && error.code === 'SLOT_TAKEN') continue;
        throw error;
      }
    }
    return null;
  }

  /**
   * Task 164: the waiting client takes the held time from the offer email (the link went to the
   * client's email, so it confirms it like a code). `phone` is needed when the list had none.
   * `inTx` runs in the same transaction (the waiting list marks the entry booked).
   * `bookedInApp`: the entry was joined in the client app, so the visit earns loyalty.
   */
  async confirmWaitlistHold(
    holdId: string,
    phone: string | undefined,
    inTx: (tx: Prisma.TransactionClient) => Promise<void>,
    bookedInApp = false,
  ): Promise<{ appointment: PublicAppointmentResponse; manageToken: string }> {
    const hold = await this.prisma.appointment.findUnique({
      where: { id: holdId },
      include: { location: locationWithMenu },
    });
    if (
      !hold ||
      hold.status !== 'held' ||
      !hold.holdContact ||
      !hold.location.onlineBookingEnabled ||
      hold.startAt.getTime() <= Date.now() ||
      !hold.holdExpiresAt ||
      hold.holdExpiresAt.getTime() <= Date.now()
    ) {
      throw holdExpired();
    }
    const contact = { ...(hold.holdContact as unknown as HoldContact) };
    if (phone) contact.phone = phone;
    if (!contact.phone) {
      throw new AppException(HttpStatus.BAD_REQUEST, 'PHONE_REQUIRED', 'Give a phone number', [
        { path: 'phone', message: 'required' },
      ]);
    }
    // Task 161b: the salon's cancellation guard applies to waiting-list offers too.
    const { needsApproval } = await this.checkGuard(hold, contact, true, null);
    const manageToken = generateToken();
    const appointment = await this.prisma.$transaction(async (tx) => {
      const confirmed = await this.complete(tx, hold, contact, {
        emailConfirmed: true,
        wishes: {},
        manageToken,
        needsApproval,
        bookedInApp,
      });
      await inTx(tx);
      return confirmed;
    });
    return { appointment: this.toPublic(appointment), manageToken };
  }

  /**
   * "2 minutes left. Extend?": the slot stays held for HOLD_MINUTES from now. The row lock keeps
   * it in turn with the confirmation and with the job that marks holds expired: whichever is
   * first wins, and an ended hold never comes back. A code already sent lasts as long as the hold.
   */
  async extendHold(holdId: string, holdToken: string): Promise<HoldExtendedResponse> {
    await this.activeHold(holdId, holdToken);
    return this.prisma.$transaction(async (tx) => {
      const endsAt = await this.lockHold(tx, holdId);
      const hold = await tx.appointment.findUniqueOrThrow({
        where: { id: holdId },
        select: { startAt: true, holdExtensions: true },
      });
      const now = Date.now();
      // The second tap of a double tap: the time was given a moment ago, so it is not counted.
      if (endsAt.getTime() > now + (HOLD_MINUTES - 1) * MINUTE_MS) {
        return {
          expiresAt: endsAt.toISOString(),
          extensionsLeft: MAX_HOLD_EXTENSIONS - hold.holdExtensions,
        };
      }
      // Not the salon's minimum notice: the client got this time within it and may confirm it
      // until the hold ends.
      if (hold.holdExtensions >= MAX_HOLD_EXTENSIONS || hold.startAt.getTime() <= now) {
        throw new AppException(
          HttpStatus.CONFLICT,
          'HOLD_NOT_EXTENDABLE',
          'This time cannot be held any longer',
        );
      }
      const expiresAt = new Date(now + HOLD_MINUTES * MINUTE_MS);
      const { holdExtensions } = await tx.appointment.update({
        where: { id: holdId },
        data: { holdExpiresAt: expiresAt, holdExtensions: { increment: 1 } },
        select: { holdExtensions: true },
      });
      await tx.verificationCode.updateMany({
        where: { appointmentId: holdId },
        data: { expiresAt },
      });
      return {
        expiresAt: expiresAt.toISOString(),
        extensionsLeft: MAX_HOLD_EXTENSIONS - holdExtensions,
      };
    });
  }

  /** Releases a hold the client no longer wants (e.g. closed the form). */
  async releaseHold(holdId: string, holdToken: string): Promise<void> {
    const { count } = await this.prisma.appointment.updateMany({
      where: { id: holdId, holdTokenHash: hashToken(holdToken), status: 'held' },
      data: { status: 'expired' },
    });
    if (count) this.funnel.released(holdId);
  }

  // ── 2. Contact details and email code ─────────────────

  /**
   * Whether a code by SMS may stand for this email: no card of the salon has the address yet, or
   * the card that has it carries this very phone. Otherwise the address must be confirmed by
   * email — a visit must not be attached to someone else's card on the strength of a phone alone.
   */
  private async phoneOwnsCard(
    organizationId: string,
    contact: { email: string; phone: string },
    tx: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<boolean> {
    const card = await tx.customer.findUnique({
      where: { organizationId_email: { organizationId, email: contact.email } },
      select: { phone: true },
    });
    return card === null || card.phone === contact.phone;
  }

  async sendCode(
    holdId: string,
    input: SendCodeInput,
    ip: string | null,
  ): Promise<{ codeExpiresAt: string; channel: 'email' | 'sms' }> {
    let channel = input.codeChannel;
    if (channel === 'sms' && !this.sms.available) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'SMS_UNAVAILABLE',
        'Codes by SMS are not available. Choose email',
      );
    }
    this.limiter.hit(`code:email:${input.email}`, 10, 60 * MINUTE_MS);
    const hold = await this.activeHold(holdId, input.holdToken);
    if (channel === 'sms' && !(await this.phoneOwnsCard(hold.location.organizationId, input))) {
      // The salon already knows this address under another number: an SMS would prove the phone
      // only, yet the visit would land on that card ("My visits", reviews, the manage link by
      // email). The code goes to the address instead; the answer says so.
      channel = 'email';
    }
    // Every SMS costs money: at most 5 per phone number an hour.
    if (channel === 'sms') this.limiter.hit(`code:phone:${input.phone}`, 5, 60 * MINUTE_MS);
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const contact: HoldContact = {
      name: input.name,
      phone: input.phone,
      email: input.email,
      locale: input.locale,
      marketingConsent: input.marketingConsent,
      ip,
      codeChannel: channel,
    };

    const codeHash = this.codeHash(hold.id, code);
    const { expiresAt, ...before } = await this.prisma.$transaction(async (tx) => {
      // Serialize resends on the hold, including the first send (no code row yet).
      // A code lasts exactly as long as its hold: at most HOLD_MINUTES, never longer.
      const expiresAt = await this.lockHold(tx, hold.id);
      // A wrong guess counted right now must not be lost if this code is taken back.
      await tx.$queryRaw`
        SELECT id FROM verification_code WHERE appointment_id = ${hold.id}::uuid FOR UPDATE`;
      const { holdContact, locale } = await tx.appointment.findUniqueOrThrow({
        where: { id: hold.id },
        select: { holdContact: true, locale: true },
      });
      const existing = await tx.verificationCode.findUnique({
        where: { appointmentId: hold.id },
      });
      if (existing && existing.sendCount >= MAX_CODE_SENDS) {
        throw new AppException(
          HttpStatus.TOO_MANY_REQUESTS,
          'TOO_MANY_CODES',
          'The code was sent 3 times already. Choose the time again',
        );
      }

      await tx.appointment.update({
        where: { id: hold.id },
        data: {
          holdContact: contact as unknown as Prisma.InputJsonValue,
          locale: input.locale,
        },
      });
      // A new code replaces the previous one.
      await tx.verificationCode.upsert({
        where: { appointmentId: hold.id },
        create: {
          appointmentId: hold.id,
          email: input.email,
          codeHash,
          expiresAt,
        },
        update: {
          email: input.email,
          codeHash,
          expiresAt,
          attempts: 0,
          sendCount: { increment: 1 },
        },
      });
      return { holdContact, locale, code: existing, expiresAt };
    });

    // Sent after the commit: a slow provider must not hold the row and a connection.
    try {
      if (channel === 'sms') {
        await this.sms.sendCode(input.phone, renderCodeSms(input.locale, code, hold.location.name));
      } else {
        const { subject, text } = renderCodeEmail(input.locale, code, hold.location.name);
        await this.mail.sendCode({
          to: input.email,
          subject,
          text,
          lang: input.locale,
          senderName: hold.location.name,
          ...(hold.location.email ? { replyTo: hold.location.email } : {}),
        });
      }
    } catch (error) {
      // The sending error is what the client has to see, also when the code stays as it is.
      // No answer in time: the letter may still come, so its code stays the only valid one.
      if (error instanceof DeliveryTimeout) throw error;
      await this.takeBackCode(hold.id, codeHash, before).catch(() => undefined);
      throw error;
    }
    this.funnel.codeSent(hold.id, input.email);
    return { codeExpiresAt: expiresAt.toISOString(), channel };
  }

  /**
   * A code the provider refused: the previous one works again and the send is not counted.
   * Nothing changes when a newer code replaced it or the visit was booked meanwhile. How often
   * a client may try stays limited by the hourly limits, which are never given back.
   */
  private async takeBackCode(
    holdId: string,
    codeHash: string,
    before: Pick<Appointment, 'holdContact' | 'locale'> & { code: VerificationCode | null },
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      // The same order of locks as in `sendCode`; an expired or booked hold is left alone.
      // The hold may have been extended meanwhile, and the previous code lasts as long as it.
      const expiresAt = await this.lockHold(tx, holdId);
      const where = { appointmentId: holdId, codeHash };
      const { code } = before;
      const { count } = code
        ? await tx.verificationCode.updateMany({
            where,
            data: {
              email: code.email,
              codeHash: code.codeHash,
              expiresAt,
              attempts: code.attempts,
              sendCount: code.sendCount,
            },
          })
        : await tx.verificationCode.deleteMany({ where });
      if (count !== 1) return;
      await tx.appointment.update({
        where: { id: holdId },
        data: { holdContact: before.holdContact ?? Prisma.DbNull, locale: before.locale },
      });
    });
  }

  // ── 3. Confirm ────────────────────────────────────────

  async confirm(
    holdId: string,
    input: ConfirmInput,
    userAgent: string | null = null,
  ): Promise<{
    appointment: PublicAppointmentResponse;
    manageToken: string;
    clientSession: NewClientSession | null;
    products?: ChosenProductResult[];
  }> {
    const verified = await this.prisma.$transaction(async (tx) => {
      // Serialize guesses before comparing the code. A resend writes the contact and code
      // together, so it cannot commit a different contact while we hold the code row.
      const [code] = await tx.$queryRaw<
        Pick<VerificationCode, 'id' | 'codeHash' | 'expiresAt' | 'attempts' | 'sendCount'>[]
      >`
        SELECT c.id, c.code_hash AS "codeHash", c.expires_at AS "expiresAt",
               c.attempts, c.send_count AS "sendCount"
        FROM verification_code c JOIN appointment a ON a.id = c.appointment_id
        WHERE a.id = ${holdId}::uuid AND a.hold_token_hash = ${hashToken(input.holdToken)}
        FOR UPDATE OF c`;
      const hold = await this.activeHold(holdId, input.holdToken, tx);
      if (!code || !hold.holdContact) {
        throw new AppException(HttpStatus.BAD_REQUEST, 'CODE_NOT_SENT', 'Request a code first');
      }
      if (code.expiresAt.getTime() <= Date.now()) {
        throw new AppException(HttpStatus.GONE, 'CODE_EXPIRED', 'The code has expired');
      }
      if (code.attempts >= MAX_CODE_ATTEMPTS) throw tooManyAttempts();
      if (code.codeHash !== this.codeHash(hold.id, input.code)) {
        await tx.verificationCode.update({
          where: { id: code.id },
          data: { attempts: { increment: 1 } },
        });
        // Throw only after the transaction commits the failed attempt.
        return new AppException(HttpStatus.BAD_REQUEST, 'INVALID_CODE', 'Wrong code', [
          { path: 'code', message: `${MAX_CODE_ATTEMPTS - code.attempts - 1} attempts left` },
        ]);
      }
      return { hold, code };
    });
    if (verified instanceof AppException) throw verified;
    const { hold, code } = verified;
    this.funnel.codeRight(hold.id);
    const contact = hold.holdContact as unknown as HoldContact;
    // An SMS code confirms the phone, not the email address.
    const emailConfirmed = contact.codeChannel !== 'sms';
    // "My visits" is keyed by email: sign in only when the code went to that email.
    const signIn = input.signIn && emailConfirmed;
    const { needsApproval, owedGrosze } = await this.checkGuard(
      hold,
      contact,
      emailConfirmed,
      input.payNoticeAccepted,
    );
    const manageToken = generateToken();

    const confirmed = await this.prisma.$transaction(async (tx) => {
      const appointment = await this.complete(tx, hold, contact, {
        code,
        emailConfirmed,
        wishes: await this.currentWishes(tx, hold.location.id, input.wishes),
        manageToken,
        needsApproval,
        owedGrosze,
        products: input.products,
        promoCode: input.promoCode,
        invibWorkId: input.invibWorkId,
        // Booked by a client the app is signed in for from this moment on: the session the server
        // gives with it is what counts, as for a client who signed in first.
        bookedInApp: signIn && input.clientType === 'mobile',
      });
      const clientSession = signIn
        ? await createClientSession(tx, {
            email: contact.email,
            locale: contact.locale,
            clientType: input.clientType,
            userAgent,
          })
        : null;
      return { appointment, clientSession };
    });
    this.funnel.booked(hold.id, contact.email);

    return {
      appointment: this.toPublic(confirmed.appointment),
      manageToken,
      clientSession: confirmed.clientSession,
      ...(input.products ? { products: confirmed.appointment.chosenProducts } : {}),
    };
  }

  /**
   * Task 180e: a client signed in to "My visits" confirms the hold without a code: the session
   * proved `email`. Same checks and emails as the code step (cancellation guard, wishes).
   * `bookedInApp`: the session is the client app's ("mobile"), so the visit earns loyalty
   * (owner's rule 30.11.2026) — decided by the caller from the session, never from the request.
   */
  async confirmSignedIn(
    holdId: string,
    input: SignedInConfirmInput,
    email: string,
    ip: string | null,
    bookedInApp = false,
  ): Promise<{
    appointment: PublicAppointmentResponse;
    manageToken: string;
    products?: ChosenProductResult[];
  }> {
    const hold = await this.activeHold(holdId, input.holdToken);
    const contact: HoldContact = {
      name: input.name,
      phone: input.phone,
      email,
      locale: input.locale,
      marketingConsent: input.marketingConsent,
      ip,
      codeChannel: 'email',
    };
    const { needsApproval, owedGrosze } = await this.checkGuard(
      hold,
      contact,
      true,
      input.payNoticeAccepted,
    );
    const manageToken = generateToken();

    const appointment = await this.prisma.$transaction(async (tx) => {
      await keepAccount(tx, email);
      const confirmed = await this.complete(tx, hold, contact, {
        emailConfirmed: true,
        wishes: await this.currentWishes(tx, hold.location.id, input.wishes),
        manageToken,
        needsApproval,
        owedGrosze,
        bookedInApp,
        products: input.products,
        promoCode: input.promoCode,
        invibWorkId: input.invibWorkId,
      });
      if (input.bonusGrosze) {
        if (confirmed.startAt.getTime() <= Date.now()) throw tooLate();
        await this.ledger.reserve(tx, confirmed, input.bonusGrosze);
      }
      // A code asked for earlier (before signing in) is not needed any more.
      await tx.verificationCode.deleteMany({ where: { appointmentId: hold.id } });
      return confirmed;
    });
    this.funnel.booked(hold.id, email);
    return {
      appointment: this.toPublic(appointment),
      manageToken,
      ...(input.products ? { products: appointment.chosenProducts } : {}),
    };
  }

  // ── 4. Manage via the link from the email ─────────────

  async confirmAttendance(token: string, start: number): Promise<void> {
    const visit = await this.byToken(token);
    const where = {
      id: visit.id,
      status: 'confirmed' as const,
      approvalRequestedAt: null,
      startAt: { equals: new Date(start), gt: new Date() },
    };
    const result = await this.prisma.appointment.updateMany({
      where: { ...where, clientConfirmedAt: null },
      data: { clientConfirmedAt: new Date() },
    });
    if (
      !result.count &&
      !(await this.prisma.appointment.count({
        where: { ...where, clientConfirmedAt: { not: null } },
      }))
    ) {
      throw tooLate();
    }
  }

  async getByToken(token: string): Promise<PublicAppointmentResponse> {
    const appointment = await this.byToken(token);
    return { ...this.toPublic(appointment), ...(await this.plusTax(appointment)) };
  }

  /**
   * Task 80: the client changes the wishes by the link, until the visit starts (even after
   * the deadline for moving it). The answers are also remembered for the next booking.
   */
  async updateWishesByToken(
    token: string,
    input: VisitWishesInput,
  ): Promise<PublicAppointmentResponse> {
    return this.updateWishes(await this.byToken(token), input);
  }

  private async currentWishes(
    tx: Prisma.TransactionClient,
    locationId: string,
    input?: VisitWishesInput,
  ) {
    if (!input) return {};
    await tx.$queryRaw`SELECT id FROM location WHERE id = ${locationId}::uuid FOR SHARE`;
    const location = await tx.location.findUniqueOrThrow({
      where: { id: locationId },
      ...locationWithMenu,
    });
    return acceptedWishes(location, input);
  }

  /** The same for the client app ("My visits"); the caller checked the visit is theirs. */
  async updateWishes(
    appointment: Appointment & { location: Location },
    input: VisitWishesInput,
  ): Promise<PublicAppointmentResponse> {
    if (appointment.status !== 'confirmed' || Date.now() >= appointment.startAt.getTime()) {
      throw tooLate();
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const wishes = await this.currentWishes(tx, appointment.location.id, input);
      const [current] = await tx.$queryRaw<{ status: string; start_at: Date }[]>`
        SELECT status, start_at FROM appointment WHERE id = ${appointment.id}::uuid FOR UPDATE`;
      if (current?.status !== 'confirmed' || current.start_at.getTime() <= Date.now()) {
        throw tooLate();
      }
      const saved = await tx.appointment.update({
        where: { id: appointment.id },
        data: wishes,
        include: { location: locationWithMenu, service: true, staff: true },
      });
      if (saved.customerId) {
        await tx.customer.update({ where: { id: saved.customerId }, data: wishes });
      }
      await this.writer.event(tx, saved.id, 'wishes_changed', 'customer', null, {});
      return saved;
    });
    return this.toPublic(updated);
  }

  async cancelByToken(
    token: string,
    reason: string | undefined,
  ): Promise<PublicAppointmentResponse> {
    return this.cancelAsClient(await this.byToken(token), reason);
  }

  async rescheduleByToken(
    token: string,
    input: ClientRescheduleInput,
  ): Promise<PublicAppointmentResponse> {
    return this.rescheduleAsClient(await this.byToken(token), input);
  }

  // ── Client changes (manage link and the "My visits" app) ──

  /** Cancels on behalf of the client, until the salon's deadline. */
  async cancelAsClient(
    appointment: ClientAppointment,
    reason: string | undefined,
  ): Promise<PublicAppointmentResponse> {
    this.assertChangeable(appointment);
    const updated = await this.prisma.$transaction(async (tx) => {
      await this.cancelIn(tx, appointment, reason);
      return tx.appointment.findUniqueOrThrow({
        where: { id: appointment.id },
        include: { location: locationWithMenu, service: true, staff: true },
      });
    });
    return this.toPublic(updated);
  }

  /**
   * The client's cancellation itself, inside the caller's transaction and whatever the salon's
   * deadline is: a client who deletes their account leaves every visit that has not started.
   */
  async cancelIn(
    tx: Prisma.TransactionClient,
    appointment: Appointment & { location: Location },
    reason: string | undefined,
    accountDeleted = false,
  ): Promise<void> {
    const cancelledAt = new Date();
    const result = await tx.appointment.updateMany({
      where: { id: appointment.id, status: 'confirmed', version: appointment.version },
      data: {
        status: 'cancelled',
        cancelledAt,
        cancelledBy: 'customer',
        cancelReason: reason ?? null,
        version: { increment: 1 },
      },
    });
    if (result.count !== 1) throw tooLate();
    const version = appointment.version + 1;
    await this.ledger.settleReservation(tx, appointment, false);
    const voucherRefundGrosze = await refundVisitVouchers(tx, appointment, null);
    // The coupons were not used after all: the client gets them back.
    const couponsReturned = await this.visitCoupons.releaseForVisit(tx, appointment.id);
    await this.writer.event(tx, appointment.id, 'cancelled', 'customer', null, {
      reason: reason ?? null,
      ...(await sameDayMoveNotice(tx, appointment.id, appointment.location.timezone, cancelledAt)),
      ...(couponsReturned > 0 ? { couponsReturned } : {}),
      ...(voucherRefundGrosze > 0 ? { voucherRefundGrosze } : {}),
    });
    await this.outbox.enqueue(tx, 'client_cancelled', { appointmentId: appointment.id, version });
    await this.outbox.enqueue(tx, 'salon_client_cancelled', {
      appointmentId: appointment.id,
      version,
      reason: reason ?? null,
      ...(accountDeleted ? { accountDeleted } : {}),
    });
  }

  /** Moves to another free time on behalf of the client, until the salon's deadline. */
  async rescheduleAsClient(
    appointment: ClientAppointment,
    input: ClientRescheduleInput,
  ): Promise<PublicAppointmentResponse> {
    this.assertChangeable(appointment);
    // The same request again (a second tap, or the first answer was lost): the visit is already
    // there, so nobody is told about a move and the cancellation guard does not count one.
    if (
      input.start === appointment.startAt.getTime() &&
      (!input.staffId || input.staffId === appointment.staffId)
    )
      return this.toPublic(appointment);
    const location = appointment.location;
    const window = this.availability.publicWindow(location, Date.now());
    const options = {
      excludeAppointmentId: appointment.id,
      // The visit keeps its length (task 70).
      durationMinutes: appointment.durationMinutes,
    };

    let free = await this.availability.staffFreeAt(
      location,
      appointment.serviceId,
      input.staffId,
      input.start,
      window,
      options,
    );
    if (free.length === 0) throw slotTaken();
    // Keep the same staff member when possible.
    if (!input.staffId && free.includes(appointment.staffId)) free = [appointment.staffId];

    // Task 602: the free times above were computed with the service's current buffer, so the
    // visit is written with it too (the stored one may be older and longer → 409 for an offered time).
    const { bufferMinutes } = await this.prisma.service.findUniqueOrThrow({
      where: { id: appointment.serviceId },
      select: { bufferMinutes: true },
    });
    const times = {
      ...timesFor(input.start, { durationMinutes: appointment.durationMinutes, bufferMinutes }),
      bufferMinutes,
    };
    for (const staffId of free) {
      try {
        await this.writer.move(
          appointment,
          staffId,
          times,
          appointment.version,
          async (tx, version) => {
            await recheckMovedPromo(
              tx,
              appointment,
              staffId,
              input.start,
              this.happyHours,
              this.ledger,
            );
            await this.writer.event(tx, appointment.id, 'rescheduled', 'customer', null, {
              from: appointment.startAt.toISOString(),
              to: times.startAt.toISOString(),
              staffId,
              fromStaffId: appointment.staffId,
            });
            const moved = { ...appointment, ...times, version };
            await this.notifyBooked(tx, moved, 'client_rescheduled', 'salon_client_rescheduled');
          },
        );
        return this.toPublic(
          await this.prisma.appointment.findUniqueOrThrow({
            where: { id: appointment.id },
            include: { location: locationWithMenu, service: true, staff: true },
          }),
        );
      } catch (error) {
        if (error instanceof AppException && error.code === 'SLOT_TAKEN') continue;
        throw error;
      }
    }
    throw slotTaken();
  }

  // ── Helpers ───────────────────────────────────────────

  /**
   * Turns a live hold into a confirmed visit for `contact`: the client's card, consents, the
   * manage link, history and the booking emails. Throws HOLD_EXPIRED when the hold is gone
   * (checked with the database clock). Used by the code step and by waiting-list offers (164).
   */
  private async complete(
    tx: Prisma.TransactionClient,
    hold: Appointment & { location: Location },
    contact: HoldContact,
    opts: {
      code?: { id: string; sendCount: number };
      emailConfirmed: boolean;
      wishes: ReturnType<typeof acceptedWishes>;
      manageToken: string;
      /** Task 161b: the salon's cancellation guard asks the salon to accept this visit first. */
      needsApproval?: boolean;
      /** Task Q9: the client was told to pay the missed visits (this amount) in the salon. */
      owedGrosze?: number | null;
      /** Owner's rule 30.11.2026: confirmed through the client app's session → earns loyalty. */
      bookedInApp?: boolean;
      promoCode?: PromoRequest;
      /** "Dodaj produkt do wizyty" (owner 06.12.2026): products to put aside for this visit. */
      products?: readonly { productId: string; quantity: number }[];
      invibWorkId?: string;
    },
  ): Promise<ClientAppointment & { chosenProducts: ChosenProductResult[] }> {
    const {
      emailConfirmed,
      wishes,
      manageToken,
      needsApproval = false,
      owedGrosze = null,
      bookedInApp = false,
      products = [],
    } = opts;
    if (!(await publicationAllowed(tx, hold.locationId, 'booking'))) throw notFound('Salon');
    await lockStaff(tx, hold.staffId);
    await this.lockHold(tx, hold.id);
    if (await linkedBusy(tx, { staffId: hold.staffId }, hold.startAt, hold.blockedUntil))
      throw slotTaken();
    if (opts.code) {
      // A resend or a fifth failed attempt may have won while the guard was checked.
      const consumed = await tx.verificationCode.deleteMany({
        where: {
          id: opts.code.id,
          sendCount: opts.code.sendCount,
          attempts: { lt: MAX_CODE_ATTEMPTS },
          expiresAt: { gt: new Date() },
        },
      });
      if (!consumed.count) {
        const current = await tx.verificationCode.findUnique({ where: { id: opts.code.id } });
        if (!current || current.sendCount !== opts.code.sendCount) {
          throw new AppException(HttpStatus.BAD_REQUEST, 'INVALID_CODE', 'Wrong code');
        }
        if (current.attempts >= MAX_CODE_ATTEMPTS) throw tooManyAttempts();
        throw new AppException(HttpStatus.GONE, 'CODE_EXPIRED', 'The code has expired');
      }
    }
    const updated = await tx.$executeRaw`
      UPDATE appointment SET status = 'confirmed', hold_expires_at = NULL, hold_token_hash = NULL,
        hold_contact = NULL, locale = ${contact.locale}::locale, updated_at = now()
      WHERE id = ${hold.id}::uuid AND status = 'held' AND hold_expires_at > clock_timestamp()`;
    if (updated !== 1) throw holdExpired();

    if (!emailConfirmed && !(await this.phoneOwnsCard(hold.location.organizationId, contact, tx))) {
      // The card appeared after the code was sent (see `sendCode`): the address needs its own code.
      throw new AppException(
        HttpStatus.CONFLICT,
        'EMAIL_CODE_REQUIRED',
        'This email is already known to the salon. Confirm the booking with a code sent by email',
      );
    }
    // "Mój dzień urodzin": a new card gets the birthday the client typed in the client app — only
    // when the booking proved the email is theirs, so nobody learns it by typing an address.
    const profile = emailConfirmed
      ? await tx.person.findUnique({
          where: { email: contact.email },
          select: { birthday: true },
        })
      : null;
    // Keep pasted names on the same line as the phone in salon notifications.
    const name = contact.name.replace(/[\r\n\u2028\u2029]+/gu, ' ');
    const customer = await tx.customer.upsert({
      where: {
        organizationId_email: {
          organizationId: hold.location.organizationId,
          email: contact.email,
        },
      },
      create: {
        organizationId: hold.location.organizationId,
        name,
        phone: contact.phone,
        email: contact.email,
        locale: contact.locale,
        ...(profile?.birthday ? { birthday: profile.birthday } : {}),
        ...wishes,
      },
      // An email that was not confirmed must not rewrite the salon's card of that address.
      update: emailConfirmed
        ? { name, phone: contact.phone, locale: contact.locale, ...wishes }
        : {},
    });
    if (emailConfirmed) {
      await this.bans.putOnCard(tx, customer);
      await this.endWaiting(tx, hold, contact.email);
    }
    await tx.consentRecord.createMany({
      data: [
        {
          customerId: customer.id,
          type: 'booking_terms',
          version: BOOKING_TERMS_VERSION,
          granted: true,
          ip: contact.ip,
        },
        ...(contact.marketingConsent
          ? [
              {
                customerId: customer.id,
                type: 'marketing' as const,
                version: BOOKING_TERMS_VERSION,
                granted: true,
                ip: contact.ip,
              },
            ]
          : []),
      ],
    });
    // The consent may have been taken back since the client saw it: the visit is booked anyway.
    const example =
      opts.invibWorkId &&
      (await tx.invibWork.findFirst({
        where: {
          id: opts.invibWorkId,
          staffId: hold.staffId,
          ...SHOWN_WORK,
          photo: { is: PUBLIC_PHOTO },
        },
        select: { id: true },
      }));
    const appointment = await tx.appointment.update({
      where: { id: hold.id },
      data: {
        customerId: customer.id,
        ...(example ? { exampleWorkId: example.id } : {}),
        ...(opts.promoCode
          ? await promoFields(tx, { ...hold, customerId: customer.id }, opts.promoCode)
          : {}),
        ...wishes,
        ...(needsApproval ? { approvalRequestedAt: new Date() } : {}),
        ...(owedGrosze !== null ? { owedGrosze } : {}),
        ...(bookedInApp ? { bookedInApp: true } : {}),
      },
      include: { location: locationWithMenu, service: true, staff: true },
    });
    await tx.appointmentAccessToken.create({
      data: {
        appointmentId: appointment.id,
        tokenHash: hashToken(manageToken),
        expiresAt: manageLinkExpiry(appointment.startAt, appointment.location.timezone),
      },
    });
    // "Dodaj produkt do wizyty": put aside before the salon is told (its notification lists them)
    // and before the earlier "next visit" choices, so a product chosen now is not put aside twice.
    const chosenProducts = products.length
      ? await putAsideChosen(
          tx,
          { id: appointment.id, locationId: appointment.locationId, customerId: customer.id },
          products,
        )
      : [];
    await this.writer.event(tx, appointment.id, 'confirmed', 'customer', null, {
      source: 'online',
      ...(needsApproval ? { awaitingApproval: true } : {}),
      ...(owedGrosze !== null ? { payNotice: true, owedGrosze } : {}),
    });
    // Audit EJ fix: "Odłóż na następną wizytę" chosen on an earlier visit comes to this one.
    await moveChosenToVisit(tx, appointment);
    if (needsApproval) {
      // Task 161b: "the salon will confirm" to the client, "please confirm" to the salon; the
      // confirmation and the reminder follow when the salon accepts the visit.
      const payload = { appointmentId: appointment.id, version: appointment.version };
      await this.outbox.enqueue(tx, 'client_awaiting_approval', payload);
      await this.outbox.enqueue(tx, 'salon_approval_needed', payload);
    } else {
      await this.notifyBooked(tx, appointment, 'client_confirmation', 'salon_new_booking');
    }
    return { ...appointment, chosenProducts };
  }

  /**
   * The client booked what they were waiting for (this service and day, a time and a specialist
   * that suit the entry): the entry is done and a time held for it goes back. An entry for other
   * hours or another specialist waits on.
   */
  private async endWaiting(
    tx: Prisma.TransactionClient,
    visit: Appointment & { location: Location },
    email: string,
  ): Promise<void> {
    const { date, time } = instantToLocal(visit.startAt.getTime(), visit.location.timezone);
    const entries = await tx.waitlistEntry.findMany({
      where: {
        locationId: visit.locationId,
        serviceId: visit.serviceId,
        email: sameText(email),
        date: new Date(`${date}T00:00:00Z`),
        status: { in: ['waiting', 'notified', 'offered'] },
        OR: [{ staffId: null }, { staffId: visit.staffId }],
      },
    });
    const minutes = (visit.endAt.getTime() - visit.startAt.getTime()) / MINUTE_MS;
    for (const entry of entries) {
      // Taking an offer marks its own entry.
      if (entry.offerAppointmentId === visit.id || !inWindow(entry, [{ time }], minutes).length)
        continue;
      const [done] = await tx.waitlistEntry.updateManyAndReturn({
        where: { id: entry.id, status: { in: ['waiting', 'notified', 'offered'] } },
        data: { status: 'booked' },
        select: { offerAppointmentId: true },
      });
      if (done?.offerAppointmentId)
        await tx.appointment.updateMany({
          where: { id: done.offerAppointmentId, status: 'held' },
          data: { status: 'expired' },
        });
    }
  }

  /** Writes one hold for `staffId` at `start` at that specialist's price; SLOT_TAKEN if not free. */
  private async placeHold(
    location: Location,
    service: Service,
    staffId: string,
    start: number,
    hold: {
      previousId?: string;
      onHeld?: OnWaitlistHold;
      expiresAt: Date;
      holdTokenHash: string;
      staffChosenByClient: boolean;
      holdContact?: HoldContact;
      locale?: Locale;
      /** Task Q2: where the booking came from (null = not known). */
      channel?: string;
      channelStaffId?: string;
    },
  ) {
    // The specialist's own price and duration of the service, if any (tasks 62, 70).
    const offer = await offerFor(this.prisma, staffId, service);
    const times = timesFor(start, { ...service, durationMinutes: offer.durationMinutes });
    // The salon's happy hours (task 16) set the price for this staff member and time; booked
    // online now, so "Last Minute" rules count too (task Q7).
    const price = await this.happyHours.priceFor(this.prisma, location, {
      staffId,
      serviceId: service.id,
      start,
      listPriceGrosze: offer.priceGrosze,
      bookedOnlineAt: Date.now(),
    });
    const created = await this.writer.write(staffId, times, async (tx) => {
      if (!(await publicationAllowed(tx, location.id, 'booking'))) throw notFound('Salon');
      let holdExtensions = 0;
      if (hold.previousId) {
        const [released] = await tx.appointment.updateManyAndReturn({
          where: { id: hold.previousId, locationId: location.id, status: 'held' },
          data: { status: 'expired' },
          select: { staffId: true, startAt: true, blockedUntil: true, holdExtensions: true },
        });
        if (!released) throw holdExpired();
        // The same specialist's same time held anew is an extension too, by another way.
        if (
          released.staffId === staffId &&
          released.startAt < times.blockedUntil &&
          released.blockedUntil > times.startAt
        ) {
          // Thrown inside the transaction: the previous hold stays as it was.
          if (released.holdExtensions >= MAX_HOLD_EXTENSIONS) throw heldTooLong();
          holdExtensions = released.holdExtensions + 1;
        }
      }
      const visit = await tx.appointment.create({
        data: {
          locationId: location.id,
          staffId,
          serviceId: service.id,
          status: 'held',
          source: 'online',
          staffChosenByClient: hold.staffChosenByClient,
          ...times,
          holdExpiresAt: hold.expiresAt,
          holdTokenHash: hold.holdTokenHash,
          holdExtensions,
          ...(hold.holdContact
            ? { holdContact: hold.holdContact as unknown as Prisma.InputJsonValue }
            : {}),
          ...(hold.locale ? { locale: hold.locale } : {}),
          ...(hold.channel ? { channel: hold.channel } : {}),
          ...(hold.channelStaffId ? { channelStaffId: hold.channelStaffId } : {}),
          ...price,
          durationMinutes: offer.durationMinutes,
          bufferMinutes: service.bufferMinutes,
        },
        include: { staff: true },
      });
      await hold.onHeld?.(tx, visit);
      return visit;
    });
    return { hold: created, times, price };
  }

  /** Task Q2: whether `staffId` is a specialist of the salon (any status; the QR may be old). */
  private async isStaffOf(locationId: string, staffId: string): Promise<boolean> {
    const staff = await this.prisma.staffMember.findFirst({
      where: { id: staffId, locationId },
      select: { id: true },
    });
    return staff !== null;
  }

  private codeHash(holdId: string, code: string): string {
    return hashToken(`${holdId}:${code}`);
  }

  /**
   * Task 161b: a client the salon's cancellation guard marks with "phone only" or "pay the missed
   * visits first" cannot book online: the slot is let go and the client is told why. The amount is
   * shown only when the code confirmed the email (an SMS code proves the phone, not the card).
   * With "approval" the booking goes on and waits for the salon: returns true.
   * Task 612: the client is looked up by the email; when the code came by SMS, the phone is what
   * was proven, so the salon's cards with that phone count too (a marked client with a fresh
   * email and the same phone is still the marked client).
   * Task Q9: with "pay the missed visits first" the client may book online after the notice
   * "you pay the missed visits and this one in the salon": without `payNoticeAccepted` the answer
   * is BOOKING_PAY_FIRST and the held time stays, with it the visit is booked and remembers the
   * amount. `payNoticeAccepted: null` — no way to show the notice (a waiting-list offer link):
   * the time is let go as before. A client the salon trusts (Q9) is never stopped.
   */
  private async checkGuard(
    hold: Pick<Appointment, 'id' | 'locationId' | 'holdContact'> & { location: Location },
    contact: HoldContact,
    emailConfirmed: boolean,
    payNoticeAccepted: boolean | null,
  ): Promise<{ needsApproval: boolean; owedGrosze: number | null }> {
    const organizationId = hold.location.organizationId;
    const ban = emailConfirmed ? await this.keptBan(organizationId, contact.email) : null;
    // A waitlist guest may supply the phone only now. A phone match alone must
    // never reveal the amount owed on a card with a different email.
    const waitlist = payNoticeAccepted === null;
    const customers = await this.prisma.customer.findMany({
      where: {
        organizationId: hold.location.organizationId,
        anonymizedAt: null,
        OR: [
          { email: contact.email },
          ...(!emailConfirmed || waitlist ? [{ phone: contact.phone }] : []),
        ],
      },
      select: { id: true, email: true },
      take: waitlist ? undefined : 20,
    });
    let mark: Awaited<ReturnType<CancellationGuardService['check']>> = null;
    let matchedEmail = false;
    for (const customer of customers) {
      const result = await this.guard.check(hold.locationId, customer.id);
      if (!result) continue;
      mark = result;
      matchedEmail = customer.email === contact.email;
      if (!waitlist || mark.action !== 'approval') break;
    }
    if (!mark && !ban) return { needsApproval: false, owedGrosze: null };
    if ((mark?.action ?? ban?.rule) === 'approval')
      return { needsApproval: true, owedGrosze: null };
    if (mark?.action === 'prepay' && payNoticeAccepted) {
      return { needsApproval: false, owedGrosze: mark.noShowAmountGrosze };
    }
    if (mark?.action === 'prepay' && payNoticeAccepted === false)
      throw payFirst(mark, hold, emailConfirmed);
    await this.prisma.appointment.updateMany({
      where: {
        id: hold.id,
        status: 'held',
        // A resend may already have replaced the contact that the salon rejected.
        ...(hold.holdContact ? { holdContact: { equals: hold.holdContact } } : {}),
      },
      data: { status: 'expired' },
    });
    this.funnel.released(hold.id);
    if (!mark || mark.action === 'phone_only') {
      throw new AppException(
        HttpStatus.FORBIDDEN,
        'BOOKING_PHONE_ONLY',
        'The salon asks this client to book by phone',
      );
    }
    throw payFirst(mark, hold, emailConfirmed && matchedEmail);
  }

  /**
   * The salon's ban from before this client deleted their account. When the salon has a card with
   * the e-mail already, the ban moves onto it first, so that it can be seen and lifted there.
   */
  private async keptBan(organizationId: string, email: string) {
    const ban = await this.bans.find(organizationId, email);
    if (!ban) return null;
    return this.prisma.$transaction(async (tx) => {
      const card = await tx.customer.findUnique({
        where: { organizationId_email: { organizationId, email } },
      });
      if (!card) return ban;
      await this.bans.putOnCard(tx, card);
      return null;
    });
  }

  /** Share one budget across preview, confirmation and later application. */
  limitPromoAttempts(ip: string | undefined, personId?: string) {
    this.limiter.hit(`promo:ip:${ip}`, 30, 10 * MINUTE_MS);
    if (personId) this.limiter.hit(`promo:person:${personId}`, 12, 10 * MINUTE_MS);
  }

  async previewPromo(id: string, token: string, code: string, email?: string) {
    const hold = await this.activeHold(id, token);
    // Only the signed-in route can look up a customer's prior redemptions.
    const customer = email
      ? await this.prisma.customer.findUnique({
          where: { organizationId_email: { organizationId: hold.location.organizationId, email } },
          select: { id: true },
        })
      : null;
    return quotePromo(this.prisma, { ...hold, customerId: customer?.id ?? null }, code);
  }

  async holdBonus(id: string, token: string, email: string) {
    const hold = await this.activeHold(id, token);
    const customer = await this.prisma.customer.findUnique({
      where: { organizationId_email: { organizationId: hold.location.organizationId, email } },
    });
    return {
      availableGrosze: customer
        ? await this.ledger.availableForVisit(this.prisma, { ...hold, customerId: customer.id })
        : 0,
    };
  }

  /** Locks a live hold and returns when it ends. */
  private async lockHold(tx: Prisma.TransactionClient, id: string): Promise<Date> {
    const [hold] = await tx.$queryRaw<{ hold_expires_at: Date | null }[]>`
      SELECT hold_expires_at FROM appointment WHERE id = ${id}::uuid AND status = 'held' FOR UPDATE`;
    if (!hold?.hold_expires_at || hold.hold_expires_at.getTime() <= Date.now()) throw holdExpired();
    return hold.hold_expires_at;
  }

  private async activeHold(
    holdId: string,
    holdToken: string,
    tx: Prisma.TransactionClient = this.prisma,
  ) {
    const hold = await tx.appointment.findFirst({
      where: { id: holdId, holdTokenHash: hashToken(holdToken), location: channelOpen('booking') },
      include: { location: locationWithMenu },
    });
    if (!hold) throw notFound('Hold');
    if (
      hold.status !== 'held' ||
      !hold.holdExpiresAt ||
      hold.holdExpiresAt.getTime() <= Date.now()
    ) {
      throw holdExpired();
    }
    return hold;
  }

  /** Task Q3: the visit behind a "manage" link, for the products put aside for it. */
  appointmentByToken(token: string) {
    return this.byToken(token);
  }

  private async byToken(token: string) {
    const access = await this.prisma.appointmentAccessToken.findUnique({
      where: { tokenHash: hashToken(token) },
      include: {
        appointment: { include: { location: locationWithMenu, service: true, staff: true } },
      },
    });
    if (!access || access.expiresAt.getTime() <= Date.now()) throw notFound('Appointment');
    return access.appointment;
  }

  private changeableUntil(appointment: Pick<Appointment, 'startAt'>, location: Location): number {
    return appointment.startAt.getTime() - location.clientCancelDeadlineMinutes * MINUTE_MS;
  }

  private assertChangeable(appointment: Appointment & { location: Location }): void {
    if (
      appointment.status !== 'confirmed' ||
      Date.now() >= this.changeableUntil(appointment, appointment.location)
    ) {
      throw tooLate();
    }
  }

  /**
   * Order candidates so the least busy specialist of the salon's day is tried first: by the part of
   * their working time that is taken, not by the number of visits. Equal ones keep the salon's order.
   */
  private async leastBusyFirst(
    staffIds: string[],
    location: Location,
    start: number,
    excludeAppointmentId?: string,
  ): Promise<string[]> {
    if (staffIds.length <= 1) return staffIds;
    const { date } = instantToLocal(start, location.timezone);
    const load = await this.availability.dayLoad(location, staffIds, date, excludeAppointmentId);
    return [...staffIds].sort((a, b) => (load.get(a) ?? 0) - (load.get(b) ?? 0));
  }

  private async notifyBooked(
    tx: Prisma.TransactionClient,
    appointment: Pick<Appointment, 'id' | 'version' | 'startAt'>,
    clientKind: 'client_confirmation' | 'client_rescheduled',
    salonKind: 'salon_new_booking' | 'salon_client_rescheduled',
  ): Promise<void> {
    const payload = { appointmentId: appointment.id, version: appointment.version };
    await this.outbox.enqueue(tx, clientKind, payload);
    await this.outbox.enqueue(tx, salonKind, payload);
    await this.outbox.enqueueReminder(tx, appointment);
  }

  /** "Plus tax" beside the price of an upcoming visit; nothing outside the USA. */
  async plusTax(a: Pick<Appointment, 'status'> & { location: Location }) {
    const taxed = a.status === 'confirmed' && (await plusTax(this.prisma, a.location)).services;
    return taxed ? { plusTax: true as const } : {};
  }

  toPublic(
    a: Appointment & {
      location: Location & { drinkMenu?: MenuRow[] };
      service: { id: string; name: string };
      staff: { id: string; displayName: string };
    },
  ): PublicAppointmentResponse {
    const local = instantToLocal(a.startAt.getTime(), a.location.timezone);
    const until = this.changeableUntil(a, a.location);
    return {
      id: a.id,
      status: a.status,
      ...promoSnapshotFields(a),
      discountGrosze: a.discountGrosze,
      start: a.startAt.toISOString(),
      end: a.endAt.toISOString(),
      date: local.date,
      time: local.time,
      timezone: a.location.timezone,
      currency: a.location.currency,
      service: {
        id: a.service.id,
        name: a.service.name,
        durationMinutes: a.durationMinutes,
        priceGrosze: a.priceGrosze,
      },
      staff: { id: a.staff.id, displayName: a.staff.displayName },
      salon: {
        name: a.location.name,
        slug: a.location.slug,
        addressLine: a.location.addressLine,
        city: a.location.city,
        postalCode: a.location.postalCode,
        state: a.location.state,
        phone: a.location.phone,
        brandColor: a.location.brandColor,
      },
      changeableUntil: new Date(until).toISOString(),
      canChange: a.status === 'confirmed' && Date.now() < until,
      awaitingApproval: a.status === 'confirmed' && a.approvalRequestedAt !== null,
      wishes: toWishes({
        ...a,
        selectedDrink: a.location.drinkMenu?.find((d) => d.id === a.wishDrinkId),
      }),
      wishQuestions: wishQuestions(a.location),
      canChangeWishes: a.status === 'confirmed' && Date.now() < a.startAt.getTime(),
    };
  }
}

/**
 * Task 161b / Q9: "pay the missed visits in the salon". The amount only when the email was
 * confirmed (an SMS code proves the phone, not who owes); `payNotice` — the client may still book
 * by repeating the request with `payNoticeAccepted: true` (not for a waiting-list offer link).
 */
function payFirst(
  mark: { noShowAmountGrosze: number },
  hold: { location: Location },
  emailConfirmed: boolean,
): AppException {
  return new AppException(
    HttpStatus.FORBIDDEN,
    'BOOKING_PAY_FIRST',
    'The salon asks this client to pay for missed visits in the salon (with this visit)',
    emailConfirmed
      ? [
          { path: 'amountGrosze', message: String(mark.noShowAmountGrosze) },
          { path: 'currency', message: hold.location.currency },
        ]
      : [],
  );
}
