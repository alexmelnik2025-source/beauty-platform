import { channelOpen, publicationAllowed } from '../common/platform-access';
import {
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { CancellationGuardService } from '../cancellation-guard/cancellation-guard.service';
import { safeError } from '../common/safe-error';
import { AppException, notFound } from '../common/app-exception';
import { generateToken, hashToken } from '../common/crypto';
import { RateLimiterService } from '../common/rate-limiter.service';
import { AuditService } from '../common/audit.service';
import type { MembershipContext } from '../common/request-context';
import { APP_CONFIG, type AppConfig } from '../config/config';
import type { Location, Prisma, WaitlistEntry } from '../generated/prisma/client';
import { LocationAccessService } from '../organizations/location-access.service';
import { PrismaService } from '../prisma/prisma.service';
import { AvailabilityService, type AvailabilityResponse } from '../scheduling/availability.service';
import { PublicBookingService } from '../booking/public-booking.service';
import { keepAccount } from '../client/client-session';
import { addDays, instantToLocal, localToday, zonedToInstant } from '../scheduling/time';
import type {
  ClientWaitlistEntryResponse,
  ClientWaitlistResponse,
  MyWaitlistResponse,
  PublicWaitlistEntryResponse,
  SalonWaitlistEntryResponse,
  SalonWaitlistResponse,
  WaitlistJoinedResponse,
  WaitlistOfferResponse,
} from './waitlist.responses';
import {
  canSendWaitlist,
  urgentWaitlistStart,
  holdMinutesFor,
  inWindow,
  minutesOfDay,
  timeOfDay,
  type Window,
} from './waitlist-rules';
import {
  type AcceptWaitlistOfferInput,
  type ClientJoinWaitlistInput,
  type JoinWaitlistInput,
  type SalonWaitlistQuery,
} from './waitlist.schemas';
import {
  releaseUnsentOffer,
  WAITLIST_FREE,
  WAITLIST_JOINED,
  WAITLIST_OFFER,
  type WaitlistNotification,
} from './waitlist-outbox';

const offerGone = (): AppException =>
  new AppException(
    HttpStatus.GONE,
    'OFFER_GONE',
    'This time is no longer held for you. Choose another time on the booking page',
  );

/** One email may wait for at most this many days at one salon at the same time. */
export const MAX_WAITING_PER_EMAIL = 3;
const EVERY_MS = 60_000;
const TIMES_IN_EMAIL = 6;

const toDate = (date: string): Date => new Date(`${date}T00:00:00.000Z`);
const fromDate = (date: Date): string => date.toISOString().slice(0, 10);
type Free = AvailabilityResponse['slots'][number];
type Group = {
  slots: Free[];
  duration: number;
  own: Awaited<ReturnType<AvailabilityService['ownDurations']>>;
};
type QueueEntry = WaitlistEntry & { location: Location };
class StaleOffer extends Error {}
const windowOf = (e: Window) => ({
  windowFrom: e.windowFrom === null ? null : timeOfDay(e.windowFrom),
  windowTo: e.windowTo === null ? null : timeOfDay(e.windowTo),
});

const SALON_INCLUDE = {
  service: { select: { name: true } },
  staff: { select: { displayName: true } },
} satisfies Prisma.WaitlistEntryInclude;

const CLIENT_INCLUDE = {
  location: { select: { name: true, slug: true, timezone: true } },
  service: { select: { name: true } },
  staff: { select: { displayName: true } },
} satisfies Prisma.WaitlistEntryInclude;

type ClientRow = Prisma.WaitlistEntryGetPayload<{ include: typeof CLIENT_INCLUDE }>;
type HeldVisit = {
  id: string;
  startAt: Date;
  durationMinutes: number;
  staff: { displayName: string };
};

function toClient(e: ClientRow, held?: HeldVisit | null): ClientWaitlistEntryResponse {
  const local =
    e.status === 'offered' && held
      ? instantToLocal(held.startAt.getTime(), e.location.timezone)
      : null;
  return {
    id: e.id,
    salon: { name: e.location.name, slug: e.location.slug, timezone: e.location.timezone },
    serviceId: e.serviceId,
    serviceName: e.service.name,
    staffId: e.staffId,
    staffName: e.staff?.displayName ?? null,
    date: fromDate(e.date),
    status: e.status,
    notifiedAt: e.notifiedAt?.toISOString() ?? null,
    createdAt: e.createdAt.toISOString(),
    autoBook: e.autoBook,
    ...windowOf(e),
    offer:
      local && held && e.offerExpiresAt
        ? {
            date: local.date,
            time: local.time,
            staffName: held.staff.displayName,
            durationMinutes: held.durationMinutes,
            expiresAt: e.offerExpiresAt.toISOString(),
            needsPhone: !e.phone,
          }
        : null,
  };
}

type SalonRow = Prisma.WaitlistEntryGetPayload<{ include: typeof SALON_INCLUDE }>;

function toSalon(
  e: SalonRow,
  timeZone: string,
  held?: { startAt: Date } | null,
): SalonWaitlistEntryResponse {
  const offered = e.status === 'offered';
  return {
    id: e.id,
    date: fromDate(e.date),
    serviceId: e.serviceId,
    serviceName: e.service.name,
    staffId: e.staffId,
    staffName: e.staff?.displayName ?? null,
    name: e.name,
    email: e.email,
    phone: e.phone,
    status: e.status,
    createdAt: e.createdAt.toISOString(),
    notifiedAt: e.notifiedAt?.toISOString() ?? null,
    autoBook: e.autoBook,
    ...windowOf(e),
    offerTime: offered && held ? instantToLocal(held.startAt.getTime(), timeZone).time : null,
    offerExpiresAt: offered ? (e.offerExpiresAt?.toISOString() ?? null) : null,
  };
}

const salonOf = ({ name, slug, timezone }: Pick<Location, 'name' | 'slug' | 'timezone'>) => ({
  name,
  slug,
  timezone,
});

/**
 * Task 50: the waiting list. A client asks to be told when a time becomes free on a day
 * that is full; every minute (on the server that runs the background workers) waiting
 * entries are checked against the same availability the booking page shows, and each
 * client gets one email when something frees up. Tests call `sweep` directly.
 */
@Injectable()
export class WaitlistService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Waitlist');
  private timer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly availability: AvailabilityService,
    private readonly limiter: RateLimiterService,
    private readonly access: LocationAccessService,
    private readonly audit: AuditService,
    private readonly booking: PublicBookingService,
    private readonly guard: CancellationGuardService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onModuleInit(): void {
    if (this.config.OUTBOX_POLL_MS > 0) {
      this.timer = setInterval(() => void this.tick(), EVERY_MS);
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
      const notified = await this.sweep();
      if (notified > 0) this.logger.log(`Offered a free time to ${notified} waiting clients`);
    } catch (error) {
      this.logger.error('Waitlist sweep failed', safeError(error));
    } finally {
      this.running = false;
    }
  }

  async join(
    slug: string,
    input: JoinWaitlistInput & { bookedInApp?: boolean; signedIn?: boolean },
    ip: string,
  ): Promise<WaitlistJoinedResponse> {
    this.limiter.hit(`waitlist:ip:${ip}`, 20, 60 * 60_000);
    this.limiter.hit(`waitlist:email:${input.email}`, 10, 60 * 60_000);
    const location = await this.bookable(slug);
    const service = await this.prisma.service.findFirst({
      where: { id: input.serviceId, locationId: location.id, active: true },
    });
    if (!service) throw notFound('Service');
    if (input.staffId) {
      const staff = await this.prisma.staffMember.findFirst({
        where: {
          id: input.staffId,
          locationId: location.id,
          active: true,
          services: { some: { serviceId: service.id } },
        },
      });
      if (!staff) throw notFound('Staff member');
    }
    const today = localToday(Date.now(), location.timezone);
    if (input.date < today || input.date > addDays(today, location.bookingHorizonDays)) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'WAITLIST_DATE',
        'Choose a day from today to the last day the salon takes bookings for',
      );
    }
    const window = {
      windowFrom: input.windowFrom === undefined ? null : minutesOfDay(input.windowFrom),
      windowTo: input.windowTo === undefined ? null : minutesOfDay(input.windowTo),
    };
    const free = await this.availability.forPublic(location, {
      serviceId: service.id,
      staffId: input.staffId,
      from: input.date,
      to: input.date,
    });
    // Owner 08.12.2026: a free time outside the client's "od – do" does not help them.
    const own = await this.availability.ownDurations(service.id);
    if (inWindow(window, free.slots, service.durationMinutes, own).length > 0) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'SLOTS_AVAILABLE',
        window.windowFrom === null
          ? 'There are free times on this day: book one of them'
          : 'There are free times in this time window: book one of them',
      );
    }

    const date = toDate(input.date);
    return this.prisma.$transaction(async (tx) => {
      if (!(await publicationAllowed(tx, location.id, 'booking'))) throw notFound('Salon');
      if (input.signedIn) await keepAccount(tx, input.email);
      // Serialize all days for this email at this salon, including the last free place.
      const key = `waitlist:${location.id}:${input.email}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
      const active = {
        in: ['waiting', 'notified', 'offered'],
      } satisfies Prisma.WaitlistEntryWhereInput['status'];
      const same = await tx.waitlistEntry.findFirst({
        where: {
          locationId: location.id,
          serviceId: service.id,
          staffId: input.staffId ?? null,
          date,
          email: input.email,
          status: active,
        },
      });
      if (same) {
        // Asking again with another "od – do" changes the window of the same entry.
        if (
          same.status === 'waiting' &&
          (same.windowFrom !== window.windowFrom || same.windowTo !== window.windowTo)
        ) {
          await tx.waitlistEntry.updateMany({
            where: { id: same.id, status: 'waiting' },
            data: window,
          });
        }
        return { date: input.date, status: 'waiting' as const, alreadyWaiting: true };
      }
      const waiting = await tx.waitlistEntry.count({
        where: {
          locationId: location.id,
          email: input.email,
          status: active,
          date: { gte: toDate(today) },
        },
      });
      if (waiting >= MAX_WAITING_PER_EMAIL) {
        throw new AppException(
          HttpStatus.CONFLICT,
          'WAITLIST_LIMIT',
          `You can wait for at most ${MAX_WAITING_PER_EMAIL} days at this salon at a time`,
        );
      }

      const entry = await tx.waitlistEntry.create({
        data: {
          locationId: location.id,
          serviceId: service.id,
          staffId: input.staffId ?? null,
          date,
          name: input.name,
          email: input.email,
          phone: input.phone ?? null,
          locale: input.locale,
          ...window,
          // Owner 08.12.2026: no silent automatic booking (task Q8) for new entries — the
          // client confirms a held time instead. Only a signed-in client, see `joinAsClient`.
          signedIn: input.signedIn === true,
          // Owner's rule 30.11.2026: only from a client app session, see `joinAsClient`.
          bookedInApp: input.bookedInApp === true,
          // The link's token is made when the email is sent (only the email knows it).
          tokenHash: hashToken(generateToken()),
        },
      });
      await this.enqueue(tx, WAITLIST_JOINED, { entryId: entry.id });
      return { date: input.date, status: 'waiting' as const, alreadyWaiting: false };
    });
  }

  async get(token: string): Promise<PublicWaitlistEntryResponse> {
    return this.toPublic(await this.byToken(token));
  }

  /** The client leaves the list from the link in the email. Leaving twice is fine. */
  async cancel(token: string): Promise<PublicWaitlistEntryResponse> {
    const entry = await this.byToken(token);
    await this.leave(entry);
    return this.get(token);
  }

  /**
   * Task 51: the client app joins with the signed-in client's own (already confirmed) email.
   * Same rules and the same "you are on the list" email as the booking page.
   * `inApp`: the session is the client app's ("mobile"); the visit the list books for this entry
   * (from the offer) then earns loyalty (owner's rule 30.11.2026).
   * Owner 08.12.2026: `autoBook` from older apps is ignored — a freed time is held for the client
   * to confirm in the app (push) or from the email, never booked silently.
   */
  joinAsClient(
    email: string,
    slug: string,
    input: ClientJoinWaitlistInput,
    ip: string,
    inApp = false,
  ): Promise<WaitlistJoinedResponse> {
    const { autoBook: _ignored, ...rest } = input;
    return this.join(slug, { ...rest, email, bookedInApp: inApp, signedIn: true }, ip);
  }

  /**
   * Task 51: "Lista oczekujących" in the client app — the entries made with the client's email
   * in every salon, from today (in each salon's time zone) on; left/removed entries are not shown.
   */
  async listForClient(email: string, now = Date.now()): Promise<ClientWaitlistResponse> {
    const rows = await this.prisma.waitlistEntry.findMany({
      where: {
        email: email.toLowerCase(),
        status: { in: ['waiting', 'notified', 'offered'] },
        // Time zones differ by at most a day; the exact check is per salon below.
        date: { gte: toDate(addDays(fromDate(new Date(now)), -1)) },
      },
      include: CLIENT_INCLUDE,
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
      take: 200,
    });
    const items = rows.filter((e) => fromDate(e.date) >= localToday(now, e.location.timezone));
    const held = await this.heldVisits(items);
    return { items: items.map((e) => toClient(e, held.get(e.offerAppointmentId ?? ''))) };
  }

  /** The held visits of open offers, by id (for the time, the specialist and the length). */
  private async heldVisits(
    entries: Pick<WaitlistEntry, 'status' | 'offerAppointmentId'>[],
  ): Promise<Map<string, HeldVisit>> {
    const ids = entries
      .filter((e) => e.status === 'offered' && e.offerAppointmentId)
      .map((e) => e.offerAppointmentId!);
    if (ids.length === 0) return new Map();
    const visits = await this.prisma.appointment.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        startAt: true,
        durationMinutes: true,
        staff: { select: { displayName: true } },
      },
    });
    return new Map(visits.map((v) => [v.id, v]));
  }

  /** The signed-in client's own entry (404 for anyone else's), as the app shows it. */
  private async ownEntry(email: string, entryId: string) {
    const entry = await this.prisma.waitlistEntry.findFirst({
      where: { id: entryId, email: email.toLowerCase() },
      include: CLIENT_INCLUDE,
    });
    if (!entry) throw notFound('Waiting list entry');
    return entry;
  }

  private async clientView(entryId: string): Promise<ClientWaitlistEntryResponse> {
    const fresh = await this.prisma.waitlistEntry.findUniqueOrThrow({
      where: { id: entryId },
      include: CLIENT_INCLUDE,
    });
    const held = await this.heldVisits([fresh]);
    return toClient(fresh, held.get(fresh.offerAppointmentId ?? ''));
  }

  /** Task 51: the client leaves one of their own lists. Leaving twice is fine. */
  async cancelForClient(email: string, entryId: string): Promise<ClientWaitlistEntryResponse> {
    const entry = await this.ownEntry(email, entryId);
    await this.leave(entry);
    return this.clientView(entry.id);
  }

  /**
   * Owner 08.12.2026: "Potwierdź" in the app — the held time becomes a booked visit (like the
   * offer email's link). Own entries only (404 otherwise); 410 OFFER_GONE when the time is no
   * longer held; confirming twice is fine. `inApp`: confirmed in the client app (loyalty).
   */
  async confirmForClient(
    email: string,
    entryId: string,
    input: AcceptWaitlistOfferInput,
    inApp = false,
    now = Date.now(),
  ): Promise<ClientWaitlistEntryResponse> {
    const entry = await this.ownEntry(email, entryId);
    if (entry.status !== 'booked') {
      if (
        entry.status === 'offered' &&
        entry.offerExpiresAt &&
        entry.offerExpiresAt.getTime() <= now
      ) {
        await this.letGo(entry, 'missed');
        throw offerGone();
      }
      await this.takeOffer(entry, input, inApp);
    }
    return this.clientView(entry.id);
  }

  /**
   * Owner 08.12.2026: "Odrzuć" in the app — the held time goes to the next client; this client
   * stays on the list for other times ("Wypisz się" leaves it). Twice is fine.
   */
  async declineForClient(email: string, entryId: string): Promise<ClientWaitlistEntryResponse> {
    const entry = await this.ownEntry(email, entryId);
    await this.letGo(entry, 'declined');
    return this.clientView(entry.id);
  }

  /**
   * Task 50c: the location's list for owners and managers, from a day on (today in the salon's
   * time zone by default), by day and then by who asked first. Left/removed entries are not shown.
   */
  async listForSalon(
    m: MembershipContext,
    locationId: string,
    query: SalonWaitlistQuery,
  ): Promise<SalonWaitlistResponse> {
    const location = await this.access.writable(m, locationId);
    const from = query.from ?? localToday(Date.now(), location.timezone);
    const rows = await this.prisma.waitlistEntry.findMany({
      where: {
        locationId,
        // Owner 08.12.2026: booked entries stay listed with their status.
        status: { in: ['waiting', 'notified', 'offered', 'booked'] },
        date: { gte: toDate(from) },
      },
      include: SALON_INCLUDE,
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
      take: 500,
    });
    const held = await this.heldVisits(rows);
    return {
      from,
      items: rows.map((e) => toSalon(e, location.timezone, held.get(e.offerAppointmentId ?? ''))),
    };
  }

  /**
   * «Ждут места ко мне»: clients waiting from today on for the caller, or for anyone when the
   * caller performs the service. The profile is the caller's own, never a parameter.
   */
  async listMine(
    m: MembershipContext,
    userId: string,
    locationId: string,
  ): Promise<MyWaitlistResponse> {
    const location = await this.access.readable(m, locationId);
    const mine = { userId, locationId, active: true };
    const rows = await this.prisma.waitlistEntry.findMany({
      where: {
        locationId,
        status: { in: ['waiting', 'notified', 'offered'] },
        date: { gte: toDate(localToday(Date.now(), location.timezone)) },
        service: { active: true },
        OR: [{ staff: mine }, { staffId: null, service: { staff: { some: { staff: mine } } } }],
      },
      include: SALON_INCLUDE,
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
      take: 500,
    });
    const contacts = m.permissions.viewClientContacts;
    return {
      items: rows.map((e) => ({
        id: e.id,
        date: fromDate(e.date),
        serviceId: e.serviceId,
        serviceName: e.service.name,
        anyStaff: e.staffId === null,
        firstName: e.name.trim().split(/\s+/)[0]!,
        phone: contacts ? e.phone : null,
        email: contacts ? e.email : null,
        status: e.status,
        createdAt: e.createdAt.toISOString(),
        ...windowOf(e),
        needsPhone: !e.phone,
      })),
    };
  }

  /** "Usuń z listy": the salon removes a client (no email). Removing twice is fine. */
  async removeBySalon(
    m: MembershipContext,
    actorUserId: string,
    locationId: string,
    entryId: string,
  ): Promise<SalonWaitlistEntryResponse> {
    const location = await this.access.writable(m, locationId);
    const entry = await this.prisma.waitlistEntry.findFirst({
      where: { id: entryId, locationId },
    });
    if (!entry) throw notFound('Waiting list entry');
    if (['waiting', 'notified', 'offered'].includes(entry.status)) {
      const removed = await this.prisma.$transaction(async (tx) => {
        const [changed] = await tx.waitlistEntry.updateManyAndReturn({
          where: { id: entry.id, status: { in: ['waiting', 'notified', 'offered'] } },
          data: { status: 'cancelled', cancelledAt: new Date() },
          select: { offerAppointmentId: true },
        });
        if (!changed) return null;
        await this.audit.record(
          {
            organizationId: m.organizationId,
            actorUserId,
            action: 'waitlist.removed',
            entityType: 'waitlist_entry',
            entityId: entry.id,
          },
          tx,
        );
        return changed;
      });
      // An open offer's held time goes back to the booking page, also one made a moment ago.
      if (removed?.offerAppointmentId) await this.releaseHold(removed.offerAppointmentId);
    }
    const fresh = await this.prisma.waitlistEntry.findUniqueOrThrow({
      where: { id: entry.id },
      include: SALON_INCLUDE,
    });
    return toSalon(fresh, location.timezone);
  }

  /** Page past full days and clients who have reached their limit. */
  private async *queue(now: number): AsyncGenerator<QueueEntry> {
    const size = 2000;
    let cursor: string | undefined;
    for (;;) {
      const entries: QueueEntry[] = await this.prisma.waitlistEntry.findMany({
        where: {
          status: { in: ['waiting', 'notified'] },
          location: channelOpen('booking'),
          date: { gte: toDate(addDays(fromDate(new Date(now)), -1)) },
        },
        include: { location: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: size,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      yield* entries;
      if (entries.length < size) return;
      cursor = entries[entries.length - 1]!.id;
    }
  }

  /** Walk one FIFO queue. Groups share availability calculations, never priority. */
  async sweep(now = Date.now()): Promise<number> {
    // A salon may have changed a rule while a client was deciding.
    const open = await this.prisma.waitlistEntry.findMany({
      where: { status: 'offered' },
      include: { location: true },
    });
    for (const entry of open) {
      if (
        !entry.offerExpiresAt ||
        entry.offerExpiresAt.getTime() <= now ||
        !(await this.guard.canOfferWaitlist(entry))
      ) {
        await this.lapse(entry);
      }
    }

    const availability = new Map<string, Group | null>();
    const told = new Map<string, { start: number; end: number }[]>();
    let served = 0;
    for (const urgent of [true, false])
      for await (const entry of this.queue(now)) {
        const { location, serviceId, staffId } = entry;
        const date = fromDate(entry.date);
        if (!location.onlineBookingEnabled || date < localToday(now, location.timezone)) continue;
        // No overnight reservations, even for imminent starts. Recompute from live slots at 08:00.
        if (!canSendWaitlist(now, location.timezone)) continue;
        const key = `${location.id}|${serviceId}|${staffId ?? ''}|${date}`;
        let free = availability.get(key);
        if (free === undefined) {
          try {
            const { slots } = await this.availability.forPublic(
              location,
              { serviceId, staffId: staffId ?? undefined, from: date, to: date },
              { now },
            );
            const service = await this.prisma.service.findUniqueOrThrow({
              where: { id: serviceId },
              select: { durationMinutes: true },
            });
            const own = await this.availability.ownDurations(serviceId);
            free = { slots, duration: service.durationMinutes, own };
          } catch {
            free = null; // The service or specialist may no longer be available.
          }
          availability.set(key, free);
        }
        if (!free) continue;
        const { duration, own } = free;
        const endOf = (start: number, id: string) => start + (own.get(id) ?? duration) * 60_000;
        const passed = new Set(entry.passedStarts.map((d) => d.getTime()));
        const fits = inWindow(entry, free.slots, duration, own).filter(
          (s) => Date.parse(s.start) > now && !passed.has(Date.parse(s.start)),
        );
        if (entry.status === 'notified') {
          // Keep the original place in line. Once the advertised times disappear, even
          // the same start can be announced again if a later cancellation frees it.
          const announced = new Set(entry.notifiedStarts.map((d) => d.getTime()));
          if (fits.some((s) => !announced.size || announced.has(Date.parse(s.start)))) continue;
          const reset = await this.prisma.waitlistEntry.updateMany({
            where: { id: entry.id, status: 'notified', notifiedAt: entry.notifiedAt },
            data: { status: 'waiting', notifiedStarts: [] },
          });
          if (!reset.count) continue;
        }
        // First those with a start in the next hours, each time still to its oldest entry.
        const imminent = (slot: Free) => urgentWaitlistStart(Date.parse(slot.start), now);
        if (fits.some(imminent) !== urgent) continue;
        if (!fits.length || !(await this.guard.canOfferWaitlist(entry))) continue;
        const minutes = holdMinutesFor(entry);
        if (minutes > 0) {
          const slots = (urgent ? fits.filter(imminent) : fits)
            .map((slot) => {
              const start = Date.parse(slot.start);
              const staffIds = slot.staffIds.filter(
                (id) => !told.get(id)?.some((t) => t.start < endOf(start, id) && t.end > start),
              );
              return { ...slot, staffIds };
            })
            .filter((s) => s.staffIds.length);
          if (!slots.length || !(await this.belowLimit(this.prisma, entry, now))) continue;
          if (await this.offer(entry, slots, minutes, now)) {
            // A hold can overlap different starts, services and specialist preferences.
            availability.clear();
            served++;
          }
        } else {
          const slots = fits.slice(0, TIMES_IN_EMAIL);
          if (await this.tell(entry, slots, now)) {
            for (const slot of slots) {
              const start = Date.parse(slot.start);
              for (const id of slot.staffIds)
                told.set(id, [...(told.get(id) ?? []), { start, end: endOf(start, id) }]);
            }
            served++;
          }
        }
      }
    return served;
  }

  /** Count notices across entries, including declined, expired and cancelled ones. */
  private async belowLimit(tx: Prisma.TransactionClient, entry: QueueEntry, now: number) {
    const zone = entry.location.timezone;
    const since = new Date(zonedToInstant(localToday(now, zone), 0, zone));
    // Signed-in clients have their own confirmed email even if they share a phone.
    const contacts: Prisma.WaitlistEntryWhereInput[] = [{ email: entry.email }];
    if (!entry.signedIn && entry.phone) contacts.push({ phone: entry.phone, signedIn: false });
    const recent = await tx.waitlistEntry.findMany({
      where: {
        OR: contacts,
        notifiedAt: { gte: since },
      },
      select: { previousNotifiedAt: true },
      take: 2,
    });
    const previous = recent[0]?.previousNotifiedAt;
    return recent.length < 2 && (!previous || previous < since);
  }

  /** Serialize both delivery modes and all queues for the same recipient. */
  private async markNotified(
    tx: Prisma.TransactionClient,
    entry: QueueEntry,
    now: number,
    data: Prisma.WaitlistEntryUpdateManyMutationInput,
  ): Promise<boolean> {
    for (const contact of [entry.email, entry.signedIn ? null : entry.phone]) {
      if (!contact) continue;
      const key = `waitlist:notice:${contact}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
    }
    if (!(await this.belowLimit(tx, entry, now))) return false;
    const marked = await tx.waitlistEntry.updateMany({
      where: {
        id: entry.id,
        status: 'waiting',
        notifiedAt: entry.notifiedAt,
        windowFrom: entry.windowFrom,
        windowTo: entry.windowTo,
      },
      data: { ...data, notifiedAt: new Date(now), previousNotifiedAt: entry.notifiedAt },
    });
    return marked.count === 1;
  }

  private async tell(entry: QueueEntry, slots: Free[], now: number): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const marked = await this.markNotified(tx, entry, now, {
        status: 'notified',
        notifiedStarts: slots.map((s) => new Date(s.start)),
      });
      if (!marked) return false;
      await this.enqueue(
        tx,
        WAITLIST_FREE,
        {
          entryId: entry.id,
          times: slots.map((s) => s.time),
          notifiedAt: now,
        },
        String(now),
      );
      return true;
    });
  }

  /** A stale entry or a concurrent offer rolls back the hold and the message together. */
  private async offer(
    entry: QueueEntry,
    slots: Free[],
    minutes: number,
    now: number,
  ): Promise<boolean> {
    for (const slot of slots) {
      try {
        const hold = await this.booking.holdForWaitlist(
          entry.location,
          {
            serviceId: entry.serviceId,
            staffId: entry.staffId ?? undefined,
            staffIds: slot.staffIds,
            start: Date.parse(slot.start),
          },
          entry,
          minutes,
          async (tx, visit) => {
            const marked = await this.markNotified(tx, entry, now, {
              status: 'offered',
              offerAppointmentId: visit.id,
              offerExpiresAt: visit.holdExpiresAt,
              offerResult: null,
              offerTokenHash: null,
            });
            if (!marked || !visit.holdExpiresAt || visit.holdExpiresAt.getTime() <= Date.now()) {
              throw new StaleOffer();
            }
            await this.enqueue(
              tx,
              WAITLIST_OFFER,
              {
                entryId: entry.id,
                time: slot.time,
                holdId: visit.id,
                holdMinutes: minutes,
              },
              visit.id,
            );
          },
        );
        if (hold) return true;
      } catch (error) {
        if (error instanceof StaleOffer) return false;
        throw error;
      }
    }
    return false;
  }

  /** The time to answer is over. An offer that never went out keeps the client's place. */
  private async lapse(
    entry: Pick<WaitlistEntry, 'id' | 'status' | 'offerAppointmentId' | 'offerTokenHash'>,
  ): Promise<void> {
    const id = entry.offerAppointmentId;
    if (id && !entry.offerTokenHash) {
      await this.prisma.$transaction((tx) => releaseUnsentOffer(tx, entry.id, id));
    } else {
      await this.letGo(entry, 'missed');
    }
  }

  /**
   * Owner 08.12.2026: the client did not take the offered time (`declined` or `missed`): it goes
   * back to the booking page and the next client in the queue; the client waits on for other
   * times. Nothing happens unless an offer is open.
   */
  private async letGo(
    entry: Pick<WaitlistEntry, 'id' | 'status' | 'offerAppointmentId'>,
    result: 'declined' | 'missed',
  ): Promise<void> {
    if (entry.status !== 'offered') return;
    const visit = entry.offerAppointmentId
      ? await this.prisma.appointment.findUnique({
          where: { id: entry.offerAppointmentId },
          select: { startAt: true },
        })
      : null;
    const changed = await this.prisma.waitlistEntry.updateMany({
      where: { id: entry.id, status: 'offered', offerAppointmentId: entry.offerAppointmentId },
      data: {
        status: 'waiting',
        offerResult: result,
        ...(visit ? { passedStarts: { push: visit.startAt } } : {}),
      },
    });
    if (changed.count === 1 && entry.offerAppointmentId) {
      await this.releaseHold(entry.offerAppointmentId);
    }
  }

  /**
   * The client leaves: a waiting entry, one already told about free times (task 603 — it stayed on
   * the salon's list before) or an open offer (its held time goes back).
   */
  private async leave(entry: Pick<WaitlistEntry, 'id' | 'status' | 'offerAppointmentId'>) {
    if (!['waiting', 'notified', 'offered'].includes(entry.status)) return;
    // The sweep may have made an offer since `entry` was read: leave from any open status.
    const [left] = await this.prisma.waitlistEntry.updateManyAndReturn({
      where: { id: entry.id, status: { in: ['waiting', 'notified', 'offered'] } },
      data: { status: 'cancelled', cancelledAt: new Date() },
      select: { offerAppointmentId: true },
    });
    if (left?.offerAppointmentId) await this.releaseHold(left.offerAppointmentId);
  }

  private async releaseHold(appointmentId: string): Promise<void> {
    await this.prisma.appointment.updateMany({
      where: { id: appointmentId, status: 'held' },
      data: { status: 'expired' },
    });
  }

  /** Task 164: the offer behind the link in the email (no other clients, no salon notes). */
  async getOffer(token: string, now = Date.now()): Promise<WaitlistOfferResponse> {
    const entry = await this.byOfferToken(token);
    // The link may be opened before the next sweep releases the time.
    if (
      entry.status === 'offered' &&
      entry.offerExpiresAt &&
      entry.offerExpiresAt.getTime() <= now
    ) {
      await this.letGo(entry, 'missed');
      return this.toOffer(await this.byOfferToken(token));
    }
    return this.toOffer(entry);
  }

  /**
   * Task 164: "Biorę ten termin". The visit is booked like after the email code (the link went to
   * the client's email) and the usual confirmation email with the manage link follows.
   */
  async acceptOffer(
    token: string,
    input: AcceptWaitlistOfferInput,
  ): Promise<WaitlistOfferResponse> {
    const entry = await this.byOfferToken(token);
    if (entry.status !== 'booked') await this.takeOffer(entry, input);
    return this.toOffer(await this.byOfferToken(token));
  }

  /**
   * The held time of an open offer becomes the client's visit (from the email's link or, owner
   * 08.12.2026, "Potwierdź" in the app). 410 OFFER_GONE when nothing is held for them any more.
   */
  private async takeOffer(
    entry: Pick<
      WaitlistEntry,
      'id' | 'status' | 'offerAppointmentId' | 'offerExpiresAt' | 'bookedInApp'
    >,
    input: AcceptWaitlistOfferInput,
    inApp = false,
  ): Promise<void> {
    if (entry.status !== 'offered' || !entry.offerAppointmentId) throw offerGone();
    const deadline = entry.offerExpiresAt?.getTime();
    if (!deadline || deadline <= Date.now()) {
      await this.letGo(entry, 'missed');
      throw offerGone();
    }
    try {
      await this.booking.confirmWaitlistHold(
        entry.offerAppointmentId,
        input.phone,
        async (tx) => {
          const marked = await tx.waitlistEntry.updateMany({
            where: {
              id: entry.id,
              status: 'offered',
              offerAppointmentId: entry.offerAppointmentId,
            },
            data: { status: 'booked', ...(input.phone ? { phone: input.phone } : {}) },
          });
          // The transaction may have waited for a concurrent update.
          if (marked.count !== 1 || deadline <= Date.now()) throw offerGone();
        },
        entry.bookedInApp || inApp,
      );
    } catch (error) {
      if (
        error instanceof AppException &&
        (error.code === 'HOLD_EXPIRED' || error.code === 'OFFER_GONE')
      ) {
        // A concurrent confirmation of this very offer is a successful retry.
        const booked = await this.prisma.waitlistEntry.findFirst({
          where: { id: entry.id, status: 'booked', offerAppointmentId: entry.offerAppointmentId },
          select: { id: true },
        });
        if (booked) return;
        await this.letGo(entry, 'missed');
        throw offerGone();
      }
      // Task 603: the salon's cancellation guard refused this client (book by phone / pay first);
      // the held time is already released — the offer is over, the next client in the queue is
      // served by the next sweep instead of waiting for the offer to run out.
      if (
        error instanceof AppException &&
        (error.code === 'BOOKING_PHONE_ONLY' || error.code === 'BOOKING_PAY_FIRST')
      ) {
        await this.prisma.waitlistEntry.updateMany({
          where: { id: entry.id, status: 'offered', offerAppointmentId: entry.offerAppointmentId },
          data: { status: 'missed' },
        });
      }
      throw error;
    }
  }

  /**
   * Task 164: "Nie, dziękuję" — the time goes to the next client in the queue. Twice is fine.
   * Owner 08.12.2026: the client stays on the list for other times.
   */
  async declineOffer(token: string): Promise<WaitlistOfferResponse> {
    await this.letGo(await this.byOfferToken(token), 'declined');
    return this.toOffer(await this.byOfferToken(token));
  }

  private async byOfferToken(token: string) {
    const entry = await this.prisma.waitlistEntry.findUnique({
      where: { offerTokenHash: hashToken(token) },
      include: {
        location: { select: { name: true, slug: true, timezone: true, currency: true } },
        service: { select: { name: true } },
        staff: { select: { displayName: true } },
      },
    });
    if (!entry) throw notFound('Offer');
    return entry;
  }

  private async toOffer(
    entry: Awaited<ReturnType<WaitlistService['byOfferToken']>>,
  ): Promise<WaitlistOfferResponse> {
    const visit = entry.offerAppointmentId
      ? await this.prisma.appointment.findUnique({
          where: { id: entry.offerAppointmentId },
          include: { staff: { select: { displayName: true } } },
        })
      : null;
    const local = visit ? instantToLocal(visit.startAt.getTime(), entry.location.timezone) : null;
    return {
      salon: salonOf(entry.location),
      serviceId: entry.serviceId,
      serviceName: entry.service.name,
      staffName: visit?.staff.displayName ?? entry.staff?.displayName ?? null,
      date: local?.date ?? fromDate(entry.date),
      time: local?.time ?? null,
      durationMinutes: visit?.durationMinutes ?? null,
      priceGrosze: visit?.priceGrosze ?? null,
      currency: entry.location.currency,
      // Owner 08.12.2026: a let-go offer says how it ended; the entry itself waits on.
      status: entry.status === 'waiting' && entry.offerResult ? entry.offerResult : entry.status,
      expiresAt: entry.offerExpiresAt?.toISOString() ?? null,
      needsPhone: !entry.phone,
    };
  }

  private async enqueue(
    tx: Prisma.TransactionClient,
    type: typeof WAITLIST_JOINED | typeof WAITLIST_FREE | typeof WAITLIST_OFFER,
    payload: WaitlistNotification,
    /** Tells apart several messages of one type to one entry (each offer). */
    occasion?: string,
  ): Promise<void> {
    await tx.notificationOutbox.createMany({
      data: [
        {
          type,
          payload: payload as unknown as Prisma.InputJsonValue,
          dedupeKey: `${type}:${payload.entryId}${occasion ? `:${occasion}` : ''}`,
        },
      ],
      skipDuplicates: true,
    });
  }

  private async bookable(slug: string): Promise<Location> {
    const location = await this.prisma.location.findUnique({
      where: { slug: slug.toLowerCase(), ...channelOpen('booking') },
    });
    if (!location || !location.onlineBookingEnabled) throw notFound('Salon');
    return location;
  }

  private async byToken(token: string) {
    const entry = await this.prisma.waitlistEntry.findUnique({
      where: { tokenHash: hashToken(token) },
      include: {
        location: { select: { name: true, slug: true, timezone: true } },
        service: { select: { name: true } },
        staff: { select: { displayName: true } },
      },
    });
    if (!entry) throw notFound('Waiting list entry');
    return entry;
  }

  private toPublic(entry: Awaited<ReturnType<WaitlistService['byToken']>>) {
    return {
      salon: salonOf(entry.location),
      serviceId: entry.serviceId,
      serviceName: entry.service.name,
      staffId: entry.staffId,
      staffName: entry.staff?.displayName ?? null,
      date: fromDate(entry.date),
      status: entry.status,
      ...windowOf(entry),
    } satisfies PublicWaitlistEntryResponse;
  }
}
