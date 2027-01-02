import { HttpStatus, Injectable } from '@nestjs/common';
import { visibleCustomers } from '../booking/customer-visibility';
import { AppException, notFound } from '../common/app-exception';
import { AuditService } from '../common/audit.service';
import type { MembershipContext } from '../common/request-context';
import type { CancellationGuard, CustomerGuardRule, Prisma } from '../generated/prisma/client';
import { LocationAccessService } from '../organizations/location-access.service';
import { localToday, zonedToInstant } from '../scheduling/time';
import { PrismaService } from '../prisma/prisma.service';
import { BookingBansService } from './booking-bans.service';
import type {
  CancellationGuardResponse,
  GuardedClientResponse,
  GuardedClientsResponse,
  GUARD_REASONS,
} from './cancellation-guard.responses';
import type {
  ReleaseCustomerInput,
  SetCustomerRuleInput,
  UpdateCancellationGuardInput,
} from './cancellation-guard.schemas';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Late cancellations and no-shows older than this are not counted any more. */
export const GUARD_LOOKBACK_DAYS = 365;
const HISTORY_LIMIT = 50;

export type GuardReason = (typeof GUARD_REASONS)[number];
export type GuardSettings = Pick<
  CancellationGuard,
  'enabled' | 'maxChanges' | 'windowHours' | 'lateCancelMinutes' | 'maxNoShows' | 'action'
>;

/** Off, with every rule empty: what a salon has until it saves its own settings. */
export const DEFAULT_GUARD: GuardSettings = {
  enabled: false,
  maxChanges: null,
  windowHours: 720,
  lateCancelMinutes: null,
  maxNoShows: null,
  action: 'approval',
};

/** Task Q9: a client's own rule that stops them whatever the salon's guard says. */
const OWN_ACTIONS: ReadonlySet<CustomerGuardRule> = new Set(['approval', 'phone_only', 'prepay']);

/**
 * Task Q9: what stops the client now — their own rule (approval / phone_only / prepay) always;
 * with `salon`, the salon's guard when it is on and marks them; `trusted` — nothing.
 */
export function guardAction(
  rule: CustomerGuardRule,
  settings: GuardSettings,
  verdict: Pick<GuardVerdict, 'reasons'>,
): GuardSettings['action'] | null {
  if (rule === 'trusted') return null;
  if (rule !== 'salon') return rule;
  return settings.enabled && verdict.reasons.length > 0 ? settings.action : null;
}

/** One thing the client did at the salon that the guard counts. */
export interface GuardIncident {
  type: 'cancelled' | 'rescheduled' | 'no_show';
  /** When it happened; for a no-show — the start of the missed visit. */
  at: Date;
  /** The visit's start (for a cancellation — the time that was cancelled). */
  visitStart: Date;
  appointmentId: string;
  /** Time left before the original slot when it was moved on the cancellation day. */
  moveNoticeMs?: number;
  /** For a no-show: the price of the missed visit after discounts. */
  amountGrosze: number;
}

export interface GuardVerdict {
  reasons: GuardReason[];
  changes: number;
  lateCancellations: number;
  noShows: number;
  noShowAmountGrosze: number;
}

/** A cancellation by the client less than `lateCancelMinutes` before the visit. */
export function isLate(settings: GuardSettings, incident: GuardIncident): boolean {
  return (
    incident.type === 'cancelled' &&
    settings.lateCancelMinutes !== null &&
    Math.min(
      incident.visitStart.getTime() - incident.at.getTime(),
      incident.moveNoticeMs ?? Infinity,
    ) <
      settings.lateCancelMinutes * MINUTE
  );
}

/** Capture the shortest notice only on new cancellations. A later move must not mask
 * an earlier one, and changing the specialist or duration alone is not a time change. */
export async function sameDayMoveNotice(
  tx: Prisma.TransactionClient,
  appointmentId: string,
  timezone: string,
  cancelledAt: Date,
): Promise<{ moveNoticeMs?: number }> {
  const today = localToday(+cancelledAt, timezone);
  const moves = await tx.appointmentEvent.findMany({
    where: {
      appointmentId,
      type: 'rescheduled',
      createdAt: { gte: new Date(zonedToInstant(today, 0, timezone)), lte: cancelledAt },
    },
    select: { data: true, createdAt: true },
  });
  let shortest = Infinity;
  for (const { data, createdAt } of moves) {
    if (!data || typeof data !== 'object' || Array.isArray(data) || typeof data.from !== 'string')
      continue;
    const from = Date.parse(data.from);
    const to = rescheduleTarget(data);
    if (Number.isFinite(from) && to && from !== +to)
      shortest = Math.min(shortest, from - +createdAt);
  }
  return Number.isFinite(shortest) ? { moveNoticeMs: shortest } : {};
}

/**
 * The guard's rules on one client's incidents since the salon last lifted the mark:
 * N cancellations/reschedules within the window, any late cancellation, M no-shows.
 * A rule left empty never marks anyone; the counters are returned either way.
 */
export function evaluateGuard(
  settings: GuardSettings,
  incidents: GuardIncident[],
  now: Date,
): GuardVerdict {
  const windowStart = now.getTime() - settings.windowHours * HOUR;
  let changes = 0;
  let lateCancellations = 0;
  let noShows = 0;
  let noShowAmountGrosze = 0;
  for (const i of incidents) {
    if (i.type === 'no_show') {
      noShows += 1;
      noShowAmountGrosze += i.amountGrosze;
      continue;
    }
    if (i.at.getTime() >= windowStart) changes += 1;
    if (isLate(settings, i)) lateCancellations += 1;
  }
  const reasons: GuardReason[] = [];
  if (settings.maxChanges !== null && changes >= settings.maxChanges) reasons.push('changes');
  if (lateCancellations > 0) reasons.push('late_cancel');
  if (settings.maxNoShows !== null && noShows >= settings.maxNoShows) reasons.push('no_shows');
  return { reasons, changes, lateCancellations, noShows, noShowAmountGrosze };
}

/**
 * Task 161: "Ochrona przed odwołaniami". Each location may turn on rules for clients who often
 * cancel, move or miss visits; the mark is counted from the visit history on every read (nothing
 * to keep in sync), and the salon lifts it by hand — counting then starts again. Owners and
 * managers of the location only; clients of another organization are never counted or shown.
 */
@Injectable()
export class CancellationGuardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
    private readonly audit: AuditService,
    private readonly bans: BookingBansService,
  ) {}

  async get(m: MembershipContext, locationId: string): Promise<CancellationGuardResponse> {
    await this.access.readable(m, locationId);
    const row = await this.prisma.cancellationGuard.findUnique({ where: { locationId } });
    return toResponse(row);
  }

  async update(
    m: MembershipContext,
    actorUserId: string,
    locationId: string,
    input: UpdateCancellationGuardInput,
  ): Promise<CancellationGuardResponse> {
    await this.access.writable(m, locationId, 'manageSettings');
    const { version, ...data } = input;
    const saved = await this.prisma.$transaction(async (tx) => {
      const current = await tx.cancellationGuard.findUnique({ where: { locationId } });
      if ((current?.version ?? 0) !== version) throw conflict();
      let row: CancellationGuard;
      if (current) {
        const result = await tx.cancellationGuard.updateMany({
          where: { locationId, version },
          data: { ...data, version: { increment: 1 } },
        });
        if (result.count !== 1) throw conflict();
        row = await tx.cancellationGuard.findUniqueOrThrow({ where: { locationId } });
      } else {
        row = await tx.cancellationGuard.create({ data: { locationId, ...data } }).catch(() => {
          // Someone else saved the first version at the same moment.
          throw conflict();
        });
      }
      const fields = (Object.keys(data) as (keyof typeof data)[]).filter(
        (k) => (current ?? DEFAULT_GUARD)[k] !== data[k],
      );
      await this.audit.record(
        {
          organizationId: m.organizationId,
          actorUserId,
          action: 'location.cancellation_guard_set',
          entityType: 'location',
          entityId: locationId,
          metadata: { fields },
        },
        tx,
      );
      return row;
    });
    return toResponse(saved);
  }

  /** The clients the guard marks now, most incidents first. Empty while the guard is off. */
  async clients(
    m: MembershipContext,
    actorUserId: string,
    locationId: string,
    now = new Date(),
  ): Promise<GuardedClientsResponse> {
    const location = await this.access.writable(m, locationId, 'manageSettings');
    const settings = await this.settings(locationId);
    const base = {
      enabled: settings.enabled,
      action: settings.action,
      currency: location.currency,
    };
    const { incidents, releases } = await this.load(locationId, null, now);
    const marked = new Map<string, GuardVerdict>();
    if (settings.enabled) {
      for (const [customerId, list] of incidents) {
        const verdict = evaluateGuard(settings, list, now);
        if (verdict.reasons.length > 0) marked.set(customerId, verdict);
      }
    }
    // Task Q9: clients with their own rule are listed even while the salon's guard is off.
    const contacts = m.permissions.viewClientContacts;
    const customers = await this.prisma.customer.findMany({
      where: {
        ...visibleCustomers(m, actorUserId),
        anonymizedAt: null,
        OR: [
          { id: { in: [...marked.keys()] }, guardRule: 'salon' },
          { guardRule: { in: [...OWN_ACTIONS] } },
        ],
      },
      select: { id: true, name: true, phone: contacts, email: contacts, guardRule: true },
    });
    const items = customers.map((c) => {
      const v = marked.get(c.id) ?? {
        ...evaluateGuard(settings, incidents.get(c.id) ?? [], now),
        reasons: [],
      };
      return {
        customerId: c.id,
        name: c.name,
        phone: contacts ? c.phone : null,
        email: contacts ? c.email : null,
        ...v,
        releasedAt: releases.get(c.id)?.toISOString() ?? null,
        rule: c.guardRule,
      };
    });
    items.sort(
      (a, b) =>
        b.noShows +
          b.changes +
          b.lateCancellations -
          (a.noShows + a.changes + a.lateCancellations) || a.name.localeCompare(b.name, 'pl'),
    );
    return { ...base, items };
  }

  /** One client's status and history at the location (for the client's card). */
  async client(
    m: MembershipContext,
    actorUserId: string,
    locationId: string,
    customerId: string,
    now = new Date(),
  ): Promise<GuardedClientResponse> {
    const location = await this.access.writable(m, locationId, 'manageSettings');
    const { guardRule } = await this.customerOf(m, actorUserId, customerId);
    const settings = await this.settings(locationId);
    const { incidents, releases, all } = await this.load(locationId, customerId, now);
    const verdict = evaluateGuard(settings, incidents.get(customerId) ?? [], now);
    const releaseRows = await this.prisma.cancellationGuardRelease.findMany({
      where: {
        locationId,
        customerId,
        createdAt: { gte: new Date(now.getTime() - GUARD_LOOKBACK_DAYS * DAY) },
      },
      orderBy: { createdAt: 'desc' },
      take: HISTORY_LIMIT,
    });
    const history = [
      ...all.map((i) => ({
        type: i.type,
        at: i.at.toISOString(),
        visitStart: i.visitStart.toISOString(),
        late: isLate(settings, i),
        appointmentId: i.appointmentId,
        note: null,
      })),
      ...releaseRows.map((r) => ({
        type: 'released' as const,
        at: r.createdAt.toISOString(),
        visitStart: null,
        late: false,
        appointmentId: null,
        note: r.note,
      })),
    ]
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, HISTORY_LIMIT);
    return {
      customerId,
      enabled: settings.enabled,
      action: settings.action,
      currency: location.currency,
      flagged: guardAction(guardRule, settings, verdict) !== null,
      ...verdict,
      releasedAt: releases.get(customerId)?.toISOString() ?? null,
      rule: guardRule,
      history,
    };
  }

  /** "Zdejmij blokadę": counting for the client starts again from now. */
  async release(
    m: MembershipContext,
    actorUserId: string,
    locationId: string,
    customerId: string,
    input: ReleaseCustomerInput,
  ): Promise<GuardedClientResponse> {
    await this.access.writable(m, locationId, 'manageSettings');
    await this.customerOf(m, actorUserId, customerId);
    await this.prisma.$transaction(async (tx) => {
      await tx.cancellationGuardRelease.create({
        data: { locationId, customerId, releasedByUserId: actorUserId, note: input.note || null },
      });
      await this.audit.record(
        {
          organizationId: m.organizationId,
          actorUserId,
          action: 'customer.guard_released',
          entityType: 'customer',
          entityId: customerId,
        },
        tx,
      );
    });
    return this.client(m, actorUserId, locationId, customerId);
  }

  /**
   * Task Q9: "Zasady dla klienta" — the salon's own rule for one client (all its locations):
   * `salon` (the guard decides), `trusted` (never stopped) or approval / phone_only / prepay.
   */
  async setRule(
    m: MembershipContext,
    actorUserId: string,
    locationId: string,
    customerId: string,
    input: SetCustomerRuleInput,
  ): Promise<GuardedClientResponse> {
    await this.access.writable(m, locationId, 'manageSettings');
    const current = await this.customerOf(m, actorUserId, customerId);
    if (current.guardRule !== input.rule) {
      await this.prisma.$transaction(async (tx) => {
        await tx.customer.update({
          where: { id: customerId },
          data: { guardRule: input.rule, version: { increment: 1 } },
        });
        await this.bans.forget(tx, m.organizationId, current.email);
        await this.audit.record(
          {
            organizationId: m.organizationId,
            actorUserId,
            action: 'customer.guard_rule_set',
            entityType: 'customer',
            entityId: customerId,
            metadata: { from: current.guardRule, to: input.rule },
          },
          tx,
        );
      });
    }
    return this.client(m, actorUserId, locationId, customerId);
  }

  /** Waitlist links can request salon approval but cannot collect a payment notice. */
  async canOfferWaitlist(entry: {
    location: { id: string; organizationId: string; onlineBookingEnabled: boolean };
    email: string;
    phone: string | null;
  }): Promise<boolean> {
    if (!entry.location.onlineBookingEnabled) return false;
    const cards = await this.prisma.customer.findMany({
      where: {
        organizationId: entry.location.organizationId,
        anonymizedAt: null,
        OR: [{ email: entry.email }, ...(entry.phone ? [{ phone: entry.phone }] : [])],
      },
      select: { id: true },
    });
    for (const card of cards) {
      const mark = await this.check(entry.location.id, card.id);
      if (mark && mark.action !== 'approval') return false;
    }
    return true;
  }

  /**
   * Whether the guard stops this client at the location now (for bookings, task 161b): the
   * salon's rules, or the client's own rule (Q9). null when nothing stops the client.
   */
  async check(
    locationId: string,
    customerId: string,
    now = new Date(),
  ): Promise<(GuardVerdict & { action: GuardSettings['action'] }) | null> {
    const customer = await this.prisma.customer.findUnique({
      where: { id: customerId },
      select: { guardRule: true },
    });
    const rule = customer?.guardRule ?? 'salon';
    if (rule === 'trusted') return null;
    const settings = await this.settings(locationId);
    if (rule === 'salon' && !settings.enabled) return null;
    const { incidents } = await this.load(locationId, customerId, now);
    const verdict = evaluateGuard(settings, incidents.get(customerId) ?? [], now);
    const action = guardAction(rule, settings, verdict);
    return action ? { ...verdict, action } : null;
  }

  private async settings(locationId: string): Promise<GuardSettings> {
    return (
      (await this.prisma.cancellationGuard.findUnique({ where: { locationId } })) ?? DEFAULT_GUARD
    );
  }

  private async customerOf(
    m: MembershipContext,
    actorUserId: string,
    customerId: string,
  ): Promise<{ guardRule: CustomerGuardRule; email: string | null }> {
    const customer = await this.prisma.customer.findFirst({
      where: { id: customerId, ...visibleCustomers(m, actorUserId), anonymizedAt: null },
      select: { guardRule: true, email: true },
    });
    if (!customer) throw notFound('Customer');
    return customer;
  }

  /**
   * The incidents of the last year at the location (of one client, or of every client), split
   * into those after each client's last release (counted) and all of them (the history).
   */
  private async load(
    locationId: string,
    customerId: string | null,
    now: Date,
  ): Promise<{
    incidents: Map<string, GuardIncident[]>;
    releases: Map<string, Date>;
    all: GuardIncident[];
  }> {
    const since = new Date(now.getTime() - GUARD_LOOKBACK_DAYS * DAY);
    const customer = customerId ?? { not: null };
    const [events, noShows, lastReleases] = await Promise.all([
      this.prisma.appointmentEvent.findMany({
        where: {
          OR: [
            { actor: 'customer', type: { in: ['cancelled', 'rescheduled'] } },
            { actor: 'staff', type: 'cancelled', appointment: { cancelledBy: 'customer' } },
          ],
          createdAt: { gte: since, lte: now },
          appointment: { locationId, customerId: customer },
        },
        select: {
          type: true,
          data: true,
          createdAt: true,
          appointmentId: true,
          appointment: { select: { customerId: true, startAt: true } },
        },
      }),
      this.prisma.appointment.findMany({
        where: {
          locationId,
          customerId: customer,
          status: 'no_show',
          startAt: { gte: since, lte: now },
        },
        select: {
          id: true,
          customerId: true,
          startAt: true,
          priceGrosze: true,
          discountGrosze: true,
          noShowPaidAt: true,
        },
      }),
      this.prisma.cancellationGuardRelease.groupBy({
        by: ['customerId'],
        where: { locationId, ...(customerId ? { customerId } : {}) },
        _max: { createdAt: true },
      }),
    ]);
    const releases = new Map<string, Date>();
    for (const r of lastReleases)
      if (r._max.createdAt) releases.set(r.customerId, r._max.createdAt);

    const incidents = new Map<string, GuardIncident[]>();
    const all: GuardIncident[] = [];
    const add = (owner: string, incident: GuardIncident) => {
      if (customerId) all.push(incident);
      const released = releases.get(owner);
      if (released && incident.at.getTime() <= released.getTime()) return;
      const list = incidents.get(owner);
      if (list) list.push(incident);
      else incidents.set(owner, [incident]);
    };
    for (const e of events) {
      if (!e.appointment.customerId) continue;
      add(e.appointment.customerId, {
        type: e.type === 'cancelled' ? 'cancelled' : 'rescheduled',
        at: e.createdAt,
        moveNoticeMs:
          e.data &&
          typeof e.data === 'object' &&
          !Array.isArray(e.data) &&
          typeof e.data.moveNoticeMs === 'number'
            ? e.data.moveNoticeMs
            : undefined,
        visitStart:
          e.type === 'rescheduled'
            ? (rescheduleTarget(e.data) ?? e.appointment.startAt)
            : e.appointment.startAt,
        appointmentId: e.appointmentId,
        amountGrosze: 0,
      });
    }
    for (const a of noShows) {
      if (!a.customerId) continue;
      add(a.customerId, {
        type: 'no_show',
        at: a.startAt,
        visitStart: a.startAt,
        appointmentId: a.id,
        amountGrosze: a.noShowPaidAt ? 0 : Math.max(0, a.priceGrosze - a.discountGrosze),
      });
    }
    return { incidents, releases, all };
  }
}

// A later move overwrites appointment.startAt. Older events may lack a destination.
function rescheduleTarget(data: Prisma.JsonValue): Date | null {
  if (!data || typeof data !== 'object' || Array.isArray(data) || typeof data.to !== 'string')
    return null;
  const target = new Date(data.to);
  return Number.isNaN(target.getTime()) ? null : target;
}

function toResponse(row: CancellationGuard | null): CancellationGuardResponse {
  const s = row ?? DEFAULT_GUARD;
  return {
    enabled: s.enabled,
    maxChanges: s.maxChanges,
    windowHours: s.windowHours,
    lateCancelMinutes: s.lateCancelMinutes,
    maxNoShows: s.maxNoShows,
    action: s.action,
    version: row?.version ?? 0,
  };
}

const conflict = (): AppException =>
  new AppException(
    HttpStatus.CONFLICT,
    'VERSION_CONFLICT',
    'The settings were changed by someone else. Reload and try again',
  );
