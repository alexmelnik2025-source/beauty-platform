import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { safeError } from '../common/safe-error';
import type { NotificationData } from '../common/system.responses';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { Prisma, type StaffAlertSettings } from '../generated/prisma/client';
import { staffSettles, type SettlementRules } from '../reports/settlement-mode';
import { HALF_HOUR, pendingShifts } from '../reports/shift-reminders';
import { mayViewEarnings, membershipPermissions } from '../organizations/permissions';
import { PrismaService } from '../prisma/prisma.service';
import { addDays, instantToLocal, parseClock, zonedToInstant } from '../scheduling/time';
import { todayHoursOf } from '../scheduling/today-hours';
import { DailyReports } from './daily-report.service';
import { STAFF_DAILY_REPORT, type DailyMailPayload } from './daily-report-mail';
import { alertMembership, dailyMembers } from './alert-membership';
import type { AlertType } from './alert-push';
import {
  dueMonth,
  MonthlyReports,
  statementOf,
  STAFF_MONTHLY_STATEMENT,
  STAFF_MONTHLY_SUMMARY,
  summaryOf,
  type MonthlyMailPayload,
} from './monthly';
import { openVisitWhere } from './open-visits';
import { alertSwitches } from './staff-alerts.service';
import { STAFF_SYNC_FAILED, type SyncFailedPayload } from './sync-failed-mail';

/** How often the alerts are looked at; the daily ones go within this much after their time. */
const EVERY_MS = 5 * 60_000;
const HOUR_MS = 60 * 60_000;

/** AU-C1: 08:30 in the salon's time zone; a server that was down catches up until 11:30. */
export const MORNING_MINUTE = 8 * 60 + 30;
const MORNING_LATEST = 3 * 60;
/** AU-C2: 22:00 in the salon's time zone, until midnight. */
export const UNCLOSED_MINUTE = 22 * 60;
const UNCLOSED_LATEST = 2 * 60;
/** AU-C2: a feed row lists at most this many visits (the calendar shows all). */
const MAX_LISTED = 30;

type Db = PrismaService | Prisma.TransactionClient;

interface AlertRow {
  userId: string;
  organizationId: string;
  type: AlertType;
  appointmentId?: string | null;
  data: NotificationData;
  dedupeKey: string;
}

interface SalonLocation {
  id: string;
  organizationId: string;
  timezone: string;
  staffAlertSettings: StaffAlertSettings | null;
}

type DayVisit = Prisma.AppointmentGetPayload<{
  include: {
    staff: { select: { id: true; displayName: true; userId: true; sortOrder: true } };
    service: { select: { name: true } };
    customer: { select: { name: true } };
    productReservations: { select: { name: true; quantity: true } };
  };
}>;

/**
 * Automation (owner 08.12.2026): what the app tells the people of the salon by itself. Every
 * alert is a row in the feed (🔔) — the push service sends rows it has not pushed yet — so all
 * that was sent is seen in the app. Each row has a key (one per person per day or per event):
 * several servers, or a run after a restart, never tell anyone twice. Times are the salon's
 * own clock (its time zone, summer time included). Tests call `run` with the time they want.
 */
@Injectable()
export class StaffAlertsJobs implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('StaffAlerts');
  private timer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly monthly: MonthlyReports,
    private readonly daily: DailyReports,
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
      const made = await this.run();
      if (made > 0) this.logger.log(`Made ${made} salon alerts`);
    } catch (error) {
      this.logger.error('Failed to create salon alerts', safeError(error));
    } finally {
      this.running = false;
    }
  }

  /** Makes every alert due at `now`; returns how many feed rows were made. */
  async run(now = new Date()): Promise<number> {
    const locations = await this.prisma.location.findMany({
      select: {
        id: true,
        organizationId: true,
        country: true,
        timezone: true,
        staffAlertSettings: true,
        dailyReports: { where: { enabled: true }, select: { membershipId: true }, take: 1 },
        settlementMode: true,
        countCash: true,
      },
    });
    let made = 0;
    for (const location of locations) {
      const on = alertSwitches(location.staffAlertSettings);
      if (staffSettles(location)) made += await this.settlementReminders(location, now);
      if (on.morningSummary) made += await this.morningSummary(location, now);
      const recipients = location.dailyReports.length
        ? await dailyMembers(this.prisma, location.organizationId, location.id, {
            subscribed: true,
          })
        : [];
      if (recipients.length) made += await this.dailyReports(location, recipients, now);
      if (on.unclosedVisits)
        made += await this.unclosedVisits(
          location,
          now,
          new Set(recipients.map((r) => r.member.userId)),
        );
      if (on.awaitingApproval) {
        made += await this.awaitingApproval(location, on.awaitingApprovalHours, now);
      }
      if (on.syncFailure) made += await this.syncFailure(location, now);
      if (on.monthlySummary || on.masterStatement) {
        made += await this.monthlyReports(location, on, now);
      }
    }
    const lowStockOn = locations
      .filter((l) => alertSwitches(l.staffAlertSettings).lowStock)
      .map((l) => l.id);
    made += await this.lowStock(lowStockOn, now);
    return made;
  }

  private async settlementReminders(
    location: SalonLocation & SettlementRules & { country: string },
    now: Date,
  ) {
    const { id: locationId, organizationId, timezone } = location;
    const local = instantToLocal(+now, timezone);
    const morning = this.dueDay(timezone, now, 8 * 60, EVERY_MS / 60000);
    const managerTime = this.dueDay(timezone, now, 21 * 60, EVERY_MS / 60000);
    const rows: AlertRow[] = [];
    const managers = managerTime ? await this.managers(location) : [];
    const dates = morning ? [addDays(local.date, -1), local.date] : [local.date];
    for (const date of dates) {
      const yesterday = date !== local.date;
      const { pending } = await pendingShifts(this.prisma, location, date);
      if (!pending.length) continue;
      const members = await this.prisma.membership.findMany({
        where: {
          ...alertMembership(organizationId, locationId),
          role: 'staff',
          staffAccess: { not: 'reception' },
          userId: { in: pending.flatMap((s) => (s.userId ? [s.userId] : [])) },
        },
        select: { userId: true },
      });
      const recipients = new Set(members.map((m) => m.userId));
      for (const { row, end, userId, state } of pending) {
        const elapsed = +now - end;
        const enqueue = (
          recipient: string,
          kind: 'manager' | 'end' | 'repeat' | 'morning',
          slot: string,
        ) => {
          rows.push({
            userId: recipient,
            organizationId,
            type: 'settlement.reminder',
            data: {
              locationId,
              date,
              time: local.time,
              staffName: row.name,
              shift: { staffId: row.id, missing: row.missing, kind },
            },
            dedupeKey: `settlement:${locationId}:${date}:${row.id}:${recipient}:${slot}`,
          });
        };
        if (managerTime) for (const manager of managers) enqueue(manager, 'manager', 'manager');
        if (
          !userId ||
          !recipients.has(userId) ||
          elapsed < 0 ||
          (state?.snoozedUntil && +state.snoozedUntil > +now)
        )
          continue;
        if (yesterday) {
          enqueue(userId, 'morning', 'morning');
          continue;
        }
        // Only the current polling window. A restart must not replay all evening slots.
        const slot = end + Math.floor(elapsed / HALF_HOUR) * HALF_HOUR;
        if (+now - slot < EVERY_MS && slot <= zonedToInstant(date, 22 * 60, timezone))
          enqueue(userId, slot === end ? 'end' : 'repeat', String(slot));
      }
    }
    return this.insert(this.prisma, rows);
  }

  // ── AU-C4 / AU-C10: the 1st at 09:00 ─────────

  /**
   * AU-C4: each owner gets «Podsumowanie miesiąca» of the month before (feed, push, e-mail).
   * AU-C10: each specialist with an account gets «Twoje rozliczenie» — only their own row of
   * «Wypłaty dla zespołu». Nothing for a month without visits that took place.
   */
  async monthlyReports(
    location: SalonLocation,
    on: { monthlySummary: boolean; masterStatement: boolean },
    now: Date,
  ): Promise<number> {
    const month = dueMonth(location.timezone, now);
    if (!month) return 0;
    const owners = on.monthlySummary ? await this.owners(location.organizationId) : [];
    const members = on.masterStatement
      ? await this.prisma.membership.findMany({
          where: alertMembership(location.organizationId, location.id),
          include: { staffCategory: true },
        })
      : [];
    const recipients = members
      .filter((m) => mayViewEarnings(m.role, membershipPermissions(m)))
      .map((m) => m.userId);
    const specialists = recipients.length
      ? await this.prisma.staffMember.findMany({
          where: {
            locationId: location.id,
            userId: { in: recipients },
          },
          select: { id: true, userId: true, displayName: true },
          orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
        })
      : [];
    const keys = [
      ...owners.map((u) => `summary.monthly:${location.id}:${month}:${u}`),
      ...specialists.map((s) => `statement.monthly:${location.id}:${month}:${s.userId}`),
    ];
    if (keys.length === 0) return 0;
    // Already told everyone (a later run of the same morning): no need to read the report.
    const done = await this.prisma.notification.count({ where: { dedupeKey: { in: keys } } });
    if (done === keys.length) return 0;
    const report = await this.monthly.salonReport(location.organizationId, location.id, month);
    if (report.totals.completed === 0 && report.totals.noShow === 0) return 0;
    const local = instantToLocal(now.getTime(), location.timezone);
    const base = { locationId: location.id, date: local.date, time: local.time };
    let made = 0;
    for (const userId of owners) {
      made += await this.withMail(
        {
          userId,
          organizationId: location.organizationId,
          type: 'summary.monthly',
          data: { ...base, monthly: summaryOf(report, month) },
          dedupeKey: `summary.monthly:${location.id}:${month}:${userId}`,
        },
        STAFF_MONTHLY_SUMMARY,
      );
    }
    for (const staff of specialists) {
      // Nobody else's numbers: only the specialist's own row, and only when they worked.
      if (!report.payouts.some((p) => p.staffId === staff.id)) continue;
      made += await this.withMail(
        {
          userId: staff.userId!,
          organizationId: location.organizationId,
          type: 'statement.monthly',
          data: { ...base, statement: statementOf(report, month, staff.id, staff.displayName) },
          dedupeKey: `statement.monthly:${location.id}:${month}:${staff.userId}`,
        },
        STAFF_MONTHLY_STATEMENT,
      );
    }
    return made;
  }

  /** A feed row and, with it, its e-mail — so the e-mail goes once even after the queue forgets it. */
  private withMail(row: AlertRow, mailType: string, daily?: DailyMailPayload): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      const count = await this.insert(tx, [row]);
      if (count > 0) {
        const payload: MonthlyMailPayload | DailyMailPayload = daily ?? {
          userId: row.userId,
          locationId: row.data.locationId,
          data: row.data,
        };
        await tx.notificationOutbox.createMany({
          data: [
            {
              type: mailType,
              payload: payload as unknown as Prisma.InputJsonValue,
              dedupeKey: `${mailType}:${row.dedupeKey}`,
            },
          ],
          skipDuplicates: true,
        });
      }
      return count;
    });
  }

  // ── AU-C1: «Plan dnia» at 08:30 ─────────

  async morningSummary(location: SalonLocation, now: Date): Promise<number> {
    const date = this.dueDay(location.timezone, now, MORNING_MINUTE, MORNING_LATEST);
    if (!date) return 0;
    const visits = await this.dayVisits(location, date, {
      status: { in: ['confirmed', 'completed'] },
    });
    if (visits.length === 0) return 0;
    const firstTimers = await this.firstVisits(location, visits, date);
    const time = instantToLocal(now.getTime(), location.timezone).time;
    const summarise = (own: DayVisit[], staffName?: string): NotificationData => {
      const byStaff: { staffName: string; visits: number; sort: number }[] = [];
      for (const v of own) {
        const row = byStaff.find((s) => s.staffName === v.staff.displayName);
        if (row) row.visits += 1;
        else byStaff.push({ staffName: v.staff.displayName, visits: 1, sort: v.staff.sortOrder });
      }
      byStaff.sort((a, b) => a.sort - b.sort);
      const products = new Map<string, number>();
      for (const v of own) {
        for (const p of v.productReservations) {
          products.set(p.name, (products.get(p.name) ?? 0) + p.quantity);
        }
      }
      const wishes = own
        .map((v) => ({
          time: this.localTime(v.startAt, location.timezone),
          staffName: v.staff.displayName,
          customerName: v.customer?.name ?? null,
          mood: v.wishMood,
          drink: v.wishDrinkName ?? (v.wishDrink && v.wishDrink !== 'none' ? v.wishDrink : null),
        }))
        .filter((w) => w.mood || w.drink);
      return {
        locationId: location.id,
        date,
        time,
        ...(staffName ? { staffName } : {}),
        summary: {
          visits: own.length,
          byStaff: byStaff.map(({ staffName: name, visits: count }) => ({
            staffName: name,
            visits: count,
          })),
          newClients: new Set(
            own.map((v) => v.customerId).filter((id) => id && firstTimers.has(id)),
          ).size,
          wishes,
        },
        ...(products.size
          ? { products: [...products].map(([name, quantity]) => `${name} ×${quantity}`) }
          : {}),
      };
    };
    const rows = await this.salonAndSpecialists(location, visits, (userId, own, staffName) => ({
      userId,
      organizationId: location.organizationId,
      type: 'summary.morning',
      data: summarise(own, staffName),
      dedupeKey: `summary.morning:${location.id}:${date}:${userId}`,
    }));
    return this.insert(this.prisma, rows);
  }

  /** The last shift of active staff, including offline bookings and special days. */
  private async afterClose(location: SalonLocation, date: string) {
    const { id, timezone } = location;
    const staff = await this.prisma.staffMember.findMany({
      where: { locationId: id, active: true },
      select: { id: true, workingHours: true },
    });
    const days = await todayHoursOf(
      this.prisma,
      [{ id, timezone, staff }],
      zonedToInstant(date, 720, timezone),
    );
    const end = days.get(id)?.intervals.at(-1)?.end;
    // No opening hours: retain the old evening time for visits outside the schedule.
    return end
      ? zonedToInstant(date, parseClock(end)!, timezone) + HALF_HOUR
      : zonedToInstant(date, UNCLOSED_MINUTE, timezone);
  }

  private async dailyReports(
    location: SalonLocation,
    recipients: Awaited<ReturnType<typeof dailyMembers>>,
    now: Date,
  ) {
    const { id: locationId, organizationId, timezone } = location;
    const local = instantToLocal(+now, timezone);
    // A 24:00 close belongs to yesterday. Also cover the last polling interval before midnight.
    const dates = local.minute < 60 ? [addDays(local.date, -1), local.date] : [local.date];
    let made = 0;
    for (const date of dates) {
      const key = (userId: string) => `summary.daily:${locationId}:${date}:${userId}`;
      const done = await this.prisma.notification.findMany({
        where: { dedupeKey: { in: recipients.map((r) => key(r.member.userId)) } },
        select: { dedupeKey: true },
      });
      const sent = new Set(done.map((r) => r.dedupeKey));
      let closing: number | undefined;
      for (const { member, settings } of recipients) {
        if (sent.has(key(member.userId))) continue;
        const due = settings.sendTime
          ? zonedToInstant(date, parseClock(settings.sendTime)!, timezone)
          : (closing ??= await this.afterClose(location, date));
        if (
          +now < due ||
          (date !== local.date && due < zonedToInstant(local.date, 0, timezone) - EVERY_MS)
        )
          continue;
        const row: AlertRow = {
          userId: member.userId,
          organizationId,
          type: 'summary.daily',
          data: { locationId, date, time: local.time },
          dedupeKey: key(member.userId),
        };
        if (!settings.email) {
          made += await this.insert(this.prisma, [row]);
          continue;
        }
        const payload: DailyMailPayload = {
          locationId,
          membershipId: member.id,
          version: settings.version,
          report: await this.daily.summary(location, date, now, settings.sections),
        };
        made += await this.withMail(row, STAFF_DAILY_REPORT, payload);
      }
    }
    return made;
  }

  // ── AU-C2: visits not closed, 22:00 ─────────

  /**
   * At 22:00 the visits of the day that are still open (`openVisitWhere`) are listed; nothing
   * changes on its own (money rules stay with the people).
   */
  async unclosedVisits(
    location: SalonLocation,
    now: Date,
    replaced = new Set<string>(),
  ): Promise<number> {
    const date = this.dueDay(location.timezone, now, UNCLOSED_MINUTE, UNCLOSED_LATEST);
    if (!date) return 0;
    const visits = await this.dayVisits(location, date, {
      ...openVisitWhere(now),
    });
    if (visits.length === 0) return 0;
    const time = instantToLocal(now.getTime(), location.timezone).time;
    const rows = await this.salonAndSpecialists(location, visits, (userId, own, staffName) => ({
      userId,
      organizationId: location.organizationId,
      type: 'visits.unclosed',
      data: {
        locationId: location.id,
        date,
        time,
        ...(staffName ? { staffName } : {}),
        visits: own.slice(0, MAX_LISTED).map((v) => ({
          appointmentId: v.id,
          time: this.localTime(v.startAt, location.timezone),
          staffName: v.staff.displayName,
          serviceName: v.service.name,
          customerName: v.customer?.name ?? null,
        })),
      },
      dedupeKey: `visits.unclosed:${location.id}:${date}:${userId}`,
    }));
    return this.insert(
      this.prisma,
      rows.filter((row) => !replaced.has(row.userId)),
    );
  }

  // ── AU-C9: online booking waiting for approval ─────────

  async awaitingApproval(location: SalonLocation, hours: number, now: Date): Promise<number> {
    const waiting = await this.prisma.appointment.findMany({
      where: {
        locationId: location.id,
        status: 'confirmed',
        approvalRequestedAt: { not: null, lte: new Date(now.getTime() - hours * HOUR_MS) },
        // A visit already over needs no reminder any more.
        endAt: { gt: now },
      },
      include: {
        staff: { select: { displayName: true } },
        service: { select: { name: true } },
        customer: { select: { name: true } },
      },
      orderBy: { startAt: 'asc' },
    });
    if (waiting.length === 0) return 0;
    const managers = await this.managers(location);
    const rows: AlertRow[] = [];
    for (const a of waiting) {
      const local = instantToLocal(a.startAt.getTime(), location.timezone);
      const waitingHours = Math.floor((now.getTime() - a.approvalRequestedAt!.getTime()) / HOUR_MS);
      for (const userId of managers) {
        rows.push({
          userId,
          organizationId: location.organizationId,
          type: 'appointment.awaiting_approval',
          appointmentId: a.id,
          data: {
            locationId: location.id,
            start: a.startAt.toISOString(),
            date: local.date,
            time: local.time,
            serviceName: a.service.name,
            staffName: a.staff.displayName,
            customerName: a.customer?.name ?? null,
            by: 'client',
            waitingHours,
          },
          dedupeKey: `appointment.awaiting_approval:${a.id}:${userId}`,
        });
      }
    }
    return this.insert(this.prisma, rows);
  }

  // ── AU-C6: Base failed twice in a row ─────────

  /**
   * After 2 renewals from Base in a row that failed (by schedule or «Synchronizuj teraz»), the
   * owners get a feed row, a push and an e-mail — once per run of failures: the key is the first
   * failed renewal after the last good one. A renewal that only skipped products saved for another
   * market (OTHER_MARKET) reached Base and renewed the rest: the Base card says so, not an alert.
   */
  async syncFailure(location: SalonLocation, now: Date): Promise<number> {
    const integrations = await this.prisma.shopIntegration.findMany({
      where: { locationId: location.id },
      select: { id: true },
    });
    let made = 0;
    for (const integration of integrations) {
      const renewal: Prisma.ShopSyncRunWhereInput = {
        integrationId: integration.id,
        trigger: { in: ['schedule', 'manual'] },
      };
      const lastGood = await this.prisma.shopSyncRun.findFirst({
        where: {
          ...renewal,
          finishedAt: { not: null },
          OR: [{ errorCode: null }, { errorCode: 'OTHER_MARKET' }],
        },
        orderBy: { startedAt: 'desc' },
        select: { startedAt: true },
      });
      const failed = await this.prisma.shopSyncRun.findMany({
        where: {
          ...renewal,
          finishedAt: { not: null },
          errorCode: { not: null },
          ...(lastGood ? { startedAt: { gt: lastGood.startedAt } } : {}),
        },
        orderBy: { startedAt: 'asc' },
        select: { id: true, errorCode: true },
      });
      if (failed.length < 2) continue;
      const owners = await this.owners(location.organizationId);
      const local = instantToLocal(now.getTime(), location.timezone);
      const errorCode = failed.at(-1)!.errorCode!;
      for (const userId of owners) {
        const key = `shop.sync_failed:${failed[0]!.id}:${userId}`;
        made += await this.prisma.$transaction(async (tx) => {
          const count = await this.insert(tx, [
            {
              userId,
              organizationId: location.organizationId,
              type: 'shop.sync_failed',
              data: {
                locationId: location.id,
                date: local.date,
                time: local.time,
                errorCode,
                failures: failed.length,
              },
              dedupeKey: key,
            },
          ]);
          // The e-mail goes with the feed row, so it goes once even after the queue forgets it.
          if (count > 0) {
            const payload: SyncFailedPayload = {
              userId,
              locationId: location.id,
              errorCode,
              failures: failed.length,
            };
            await tx.notificationOutbox.createMany({
              data: [
                {
                  type: STAFF_SYNC_FAILED,
                  payload: payload as unknown as Prisma.InputJsonValue,
                  dedupeKey: `${STAFF_SYNC_FAILED}:${failed[0]!.id}:${userId}`,
                },
              ],
              skipDuplicates: true,
            });
          }
          return count;
        });
      }
    }
    return made;
  }

  // ── AU-C7: «Kończy się» ─────────

  /**
   * A product counted in stock whose stock is at or below its «Kończy się» level: owners and
   * managers are told once; when the stock is above the level again (a delivery), the next
   * running low is told again. The mark is taken in one statement, so two servers never both
   * tell about the same product.
   */
  async lowStock(locationIds: string[], now: Date): Promise<number> {
    // The shop holds units for visits, pickups and deliveries. Use the same free
    // quantity to arm, claim and display the alert, including after a hold is released.
    const free = Prisma.sql`GREATEST(0, product.stock_quantity - COALESCE(
      (SELECT SUM(h.quantity) FROM stock_hold h WHERE h.product_id = product.id), 0
    ))::int`;
    await this.prisma.$executeRaw`
      UPDATE product SET low_stock_notified_at = NULL
      FROM location l WHERE product.location_id = l.id AND low_stock_notified_at IS NOT NULL
        AND (COALESCE(low_stock_at, l.shop_low_stock_at) IS NULL OR stock_quantity IS NULL OR ${free} > COALESCE(low_stock_at, l.shop_low_stock_at))`;
    if (locationIds.length === 0) return 0;
    const locations = await this.prisma.location.findMany({
      where: { id: { in: locationIds } },
      select: { id: true, organizationId: true, timezone: true, staffAlertSettings: true },
    });
    let made = 0;
    for (const location of locations) {
      made += await this.prisma.$transaction(async (tx) => {
        const low = await tx.$queryRaw<
          { id: string; name: string; stock_quantity: number; low_stock_at: number }[]
        >`
          UPDATE product SET low_stock_notified_at = ${now}
          FROM location l WHERE product.location_id = l.id AND l.id = ${location.id}::uuid
            AND product.active AND low_stock_notified_at IS NULL
            AND stock_quantity IS NOT NULL AND ${free} <= COALESCE(low_stock_at, l.shop_low_stock_at)
          RETURNING product.id, product.name, ${free} AS stock_quantity, COALESCE(low_stock_at, l.shop_low_stock_at) AS low_stock_at`;
        if (low.length === 0) return 0;
        const managers = await this.managers(location, tx);
        const local = instantToLocal(now.getTime(), location.timezone);
        return this.insert(
          tx,
          low.flatMap((p) =>
            managers.map((userId): AlertRow => ({
              userId,
              organizationId: location.organizationId,
              type: 'shop.low_stock',
              data: {
                locationId: location.id,
                date: local.date,
                time: local.time,
                productId: p.id,
                productName: p.name,
                stock: p.stock_quantity,
                threshold: p.low_stock_at,
              },
              dedupeKey: `shop.low_stock:${p.id}:${now.toISOString()}:${userId}`,
            })),
          ),
        );
      });
    }
    return made;
  }

  // ── Helpers ─────────

  /**
   * The salon's local date when its clock is at `minute` (or up to `latest` minutes after);
   * null at any other time.
   */
  private dueDay(timeZone: string, now: Date, minute: number, latest: number): string | null {
    const local = instantToLocal(now.getTime(), timeZone);
    return local.minute >= minute && local.minute < minute + latest ? local.date : null;
  }

  private localTime(at: Date, timeZone: string): string {
    return instantToLocal(at.getTime(), timeZone).time;
  }

  private dayVisits(
    location: SalonLocation,
    date: string,
    where: Prisma.AppointmentWhereInput,
  ): Promise<DayVisit[]> {
    return this.prisma.appointment.findMany({
      where: {
        ...where,
        locationId: location.id,
        customerId: { not: null },
        startAt: {
          gte: new Date(zonedToInstant(date, 0, location.timezone)),
          lt: new Date(zonedToInstant(addDays(date, 1), 0, location.timezone)),
          ...(where.startAt as Prisma.DateTimeFilter | undefined),
        },
      },
      include: {
        staff: { select: { id: true, displayName: true, userId: true, sortOrder: true } },
        service: { select: { name: true } },
        customer: { select: { name: true } },
        productReservations: {
          where: { status: 'reserved', afterVisitPickup: false },
          select: { name: true, quantity: true },
          orderBy: { createdAt: 'asc' },
        },
      },
      orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
    });
  }

  /** Clients whose visit today is their first in this salon. */
  private async firstVisits(
    location: SalonLocation,
    visits: DayVisit[],
    date: string,
  ): Promise<Set<string>> {
    const ids = [...new Set(visits.map((v) => v.customerId!))];
    const earlier = await this.prisma.appointment.findMany({
      where: {
        locationId: location.id,
        customerId: { in: ids },
        startAt: { lt: new Date(zonedToInstant(date, 0, location.timezone)) },
        status: { in: ['confirmed', 'completed', 'no_show'] },
      },
      select: { customerId: true },
      distinct: ['customerId'],
    });
    const seen = new Set(earlier.map((a) => a.customerId));
    return new Set(ids.filter((id) => !seen.has(id)));
  }

  /**
   * Owners and the location's managers get the whole salon; each specialist with an account
   * (still working in the salon) gets their own visits. Someone who is both gets the salon's.
   */
  private async salonAndSpecialists(
    location: SalonLocation,
    visits: DayVisit[],
    row: (userId: string, own: DayVisit[], staffName?: string) => AlertRow,
  ): Promise<AlertRow[]> {
    const managers = await this.managers(location);
    const rows = managers.map((userId) => row(userId, visits));
    const byUser = new Map<string, DayVisit[]>();
    for (const v of visits) {
      const userId = v.staff.userId;
      if (!userId || managers.includes(userId)) continue;
      byUser.set(userId, [...(byUser.get(userId) ?? []), v]);
    }
    if (byUser.size === 0) return rows;
    const active = await this.prisma.membership.findMany({
      where: {
        ...alertMembership(location.organizationId, location.id),
        userId: { in: [...byUser.keys()] },
      },
      select: { userId: true },
    });
    for (const { userId } of active) {
      const own = byUser.get(userId)!;
      rows.push(row(userId, own, own[0]!.staff.displayName));
    }
    return rows;
  }

  /** Owners of the organization and managers of this location (active). */
  private async managers(location: SalonLocation, db: Db = this.prisma): Promise<string[]> {
    const members = await db.membership.findMany({
      where: {
        organizationId: location.organizationId,
        status: 'active',
        OR: [
          { role: 'owner' },
          { role: 'manager', locations: { some: { locationId: location.id } } },
        ],
      },
      select: { userId: true },
      orderBy: { createdAt: 'asc' },
    });
    return [...new Set(members.map((m) => m.userId))];
  }

  private async owners(organizationId: string): Promise<string[]> {
    const members = await this.prisma.membership.findMany({
      where: { organizationId, status: 'active', role: 'owner' },
      select: { userId: true },
      orderBy: { createdAt: 'asc' },
    });
    return members.map((m) => m.userId);
  }

  /** Writes the feed rows; a key already used is skipped. Returns how many were written. */
  private async insert(db: Db, rows: AlertRow[]): Promise<number> {
    if (rows.length === 0) return 0;
    const result = await db.notification.createMany({
      data: rows.map((r) => ({
        userId: r.userId,
        organizationId: r.organizationId,
        type: r.type,
        appointmentId: r.appointmentId ?? null,
        data: r.data as unknown as Prisma.InputJsonValue,
        dedupeKey: r.dedupeKey,
      })),
      skipDuplicates: true,
    });
    return result.count;
  }
}
