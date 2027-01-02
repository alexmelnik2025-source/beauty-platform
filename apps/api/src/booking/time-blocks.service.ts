import { linkedBusy } from '../scheduling/linked-calendar';
import { randomUUID } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AppException, forbidden, notFound } from '../common/app-exception';
import type { MembershipContext } from '../common/request-context';
import type { Location, Prisma, TimeBlock } from '../generated/prisma/client';
import { LocationAccessService } from '../organizations/location-access.service';
import { PrismaService } from '../prisma/prisma.service';
import { BUSY_STATUSES } from '../scheduling/slots';
import { addDays, instantToLocal, zonedToInstant } from '../scheduling/time';
import { lockLocation, lockStaff, slotTaken, versionConflict } from './appointment-writer';
import type { TimeBlockResponse, TimeBlockSeriesResponse } from './booking.responses';
import { listAppointmentsSchema } from './booking.schemas';

const MINUTE_MS = 60_000;
// 31 days, and the hour October gains when the clocks go back.
const MAX_BLOCK_MS = (31 * 24 + 1) * 60 * MINUTE_MS;

const fiveMinuteInstant = z.iso
  .datetime({ offset: true })
  .transform((value) => Date.parse(value))
  .refine((ms) => ms % (5 * MINUTE_MS) === 0, 'must be on a 5-minute mark');

const allowAppointments = z
  .boolean()
  .optional()
  .describe(
    'Allow overlap with visits at this location only. Busy time in a linked branch is never overridden. The visits stay as they are and nobody is notified. Without it: 409 APPOINTMENTS_IN_THE_WAY with affectedCount (only for people who may see these visits).',
  );

/** Same range rules as the appointment list: local dates, at most 42 days. */
export const listBlocksSchema = listAppointmentsSchema;
export type ListBlocksQuery = z.infer<typeof listBlocksSchema>;

const blockRange = <T extends { start?: number; end?: number }>(b: T) =>
  b.start === undefined ||
  b.end === undefined ||
  (b.start < b.end && b.end - b.start <= MAX_BLOCK_MS);

export const createBlockSchema = z
  .object({
    /** null = the whole location (every staff member). */
    staffId: z.uuid().nullable(),
    start: fiveMinuteInstant,
    end: fiveMinuteInstant,
    reason: z.string().trim().max(200).optional(),
    allowAppointments,
  })
  .refine(blockRange, 'end must be after start, at most 31 days later');
export type CreateBlockInput = z.infer<typeof createBlockSchema>;

/** The same time every week (launch task L4): the first block and how many weeks in a row. */
export const createBlockSeriesSchema = z
  .object({
    staffId: z.uuid().nullable(),
    start: fiveMinuteInstant,
    end: fiveMinuteInstant,
    reason: z.string().trim().max(200).optional(),
    weeks: z.number().int().min(2).max(26),
    allowAppointments,
  })
  .refine(
    // The day the clocks go back has 25 hours; `createSeries` knows the salon's time zone.
    (b) => b.start < b.end && b.end - b.start <= 25 * 60 * MINUTE_MS,
    'end must be after start, at most a day later',
  );
export type CreateBlockSeriesInput = z.infer<typeof createBlockSeriesSchema>;

export const updateBlockSchema = z
  .object({
    version: z.number().int().min(1),
    staffId: z.uuid().nullable().optional(),
    start: fiveMinuteInstant.optional(),
    end: fiveMinuteInstant.optional(),
    reason: z.string().trim().max(200).nullable().optional(),
    allowAppointments,
  })
  .refine(blockRange, 'end must be after start, at most 31 days later');
export type UpdateBlockInput = z.infer<typeof updateBlockSchema>;

export type { TimeBlockResponse, TimeBlockSeriesResponse } from './booking.responses';

/** `count` is left out when the person may not see the visits. */
const appointmentsInTheWay = (ids: string[], count: number | null): AppException =>
  new AppException(
    HttpStatus.CONFLICT,
    'APPOINTMENTS_IN_THE_WAY',
    'There are appointments in this time. Move or cancel them first',
    ids.slice(0, 20).map((id) => ({ path: 'appointmentId', message: id })),
    count === null ? undefined : { affectedCount: count },
  );

/**
 * Time blocks in the calendar. Owners and managers: any staff member or the whole
 * location. Staff: only their own time, and only with the blockOwnTime permission.
 * A block covers live appointments only with `allowAppointments` (the person was warned);
 * they stay as they are. An appointment never lands on a block (AppointmentWriter checks
 * blocks under the same locks).
 */
@Injectable()
export class TimeBlocksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
  ) {}

  async list(
    m: MembershipContext,
    userId: string,
    locationId: string,
    query: ListBlocksQuery,
  ): Promise<TimeBlockResponse[]> {
    const location = await this.access.readable(m, locationId);
    const from = zonedToInstant(query.from, 0, location.timezone);
    const to = zonedToInstant(addDays(query.to, 1), 0, location.timezone);
    const own = await this.visibleStaffIds(m, userId, locationId);
    const rows = await this.prisma.timeBlock.findMany({
      where: {
        locationId,
        deletedAt: null,
        startAt: { lt: new Date(to) },
        endAt: { gt: new Date(from) },
        ...(query.staffId ? { OR: [{ staffId: query.staffId }, { staffId: null }] } : {}),
        ...(own ? { AND: [{ OR: [{ staffId: { in: own } }, { staffId: null }] }] } : {}),
      },
      orderBy: [{ startAt: 'asc' }],
    });
    // Why a colleague is busy is their own business: only "blocked" is shown.
    const known =
      m.role === 'staff' && !m.permissions.manageAllAppointments
        ? await this.ownStaffIds(userId, locationId)
        : null;
    return rows.map((row) => {
      const block = toResponse(row, location);
      return known && row.staffId && !known.includes(row.staffId)
        ? { ...block, reason: null }
        : block;
    });
  }

  async create(
    m: MembershipContext,
    userId: string,
    locationId: string,
    input: CreateBlockInput,
  ): Promise<TimeBlockResponse> {
    const location = await this.access.readable(m, locationId);
    await this.assertMayBlock(m, userId, locationId, input.staffId);
    const mayCount = await this.maySeeVisits(m, userId, locationId, input.staffId);
    const block = await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, location, input.staffId);
      if (await this.busyElsewhere(tx, location, input.staffId, input.start, input.end))
        throw slotTaken();
      if (!input.allowAppointments) {
        const ids = await this.inTheWay(tx, location, input.staffId, input.start, input.end);
        if (ids.length > 0) throw appointmentsInTheWay(ids, mayCount ? ids.length : null);
      }
      return tx.timeBlock.create({
        data: {
          locationId,
          staffId: input.staffId,
          startAt: new Date(input.start),
          endAt: new Date(input.end),
          reason: input.reason ?? null,
          createdByUserId: userId,
        },
      });
    });
    return toResponse(block, location);
  }

  /**
   * The same local time every week for `weeks` weeks (summer/winter time is followed). Weeks
   * where appointments are already in the way are left free and listed in skippedDates; when no
   * week is free, nothing is made (409 APPOINTMENTS_IN_THE_WAY). Consent to cover visits applies only to local visits.
   */
  async createSeries(
    m: MembershipContext,
    userId: string,
    locationId: string,
    input: CreateBlockSeriesInput,
  ): Promise<TimeBlockSeriesResponse> {
    const location = await this.access.readable(m, locationId);
    await this.assertMayBlock(m, userId, locationId, input.staffId);
    const mayCount = await this.maySeeVisits(m, userId, locationId, input.staffId);
    const tz = location.timezone;
    const first = instantToLocal(input.start, tz);
    const duration = input.end - input.start;
    const nextDay = addDays(first.date, 1);
    if (duration > 24 * 60 * MINUTE_MS && input.end > zonedToInstant(nextDay, first.minute, tz)) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'end must be after start, at most a day later',
      );
    }
    // Within one day the block ends by the salon's clock, so a whole day stays whole when it has
    // 23 or 25 hours. An overnight block keeps its length.
    const last = instantToLocal(input.end, tz);
    const endMinute =
      last.date === first.date
        ? last.minute
        : last.date === nextDay && last.minute === 0
          ? 24 * 60
          : null;
    const endOn = (date: string, start: number): number => {
      const end = endMinute === null ? null : zonedToInstant(date, endMinute, tz);
      // The clocks can skip the whole block (02:00–03:00 in spring).
      return end !== null && end > start ? end : start + duration;
    };
    const seriesId = randomUUID();
    const skippedDates: string[] = [];
    const blocks = await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, location, input.staffId);
      const made: TimeBlock[] = [];
      let firstInTheWay: string[] = [];
      let affected = 0;
      for (let week = 0; week < input.weeks; week++) {
        const date = addDays(first.date, 7 * week);
        const start = week === 0 ? input.start : zonedToInstant(date, first.minute, tz);
        const end = week === 0 ? input.end : endOn(date, start);
        if (await this.busyElsewhere(tx, location, input.staffId, start, end)) {
          skippedDates.push(date);
          continue;
        }
        const inTheWay = input.allowAppointments
          ? []
          : await this.inTheWay(tx, location, input.staffId, start, end);
        if (inTheWay.length > 0) {
          affected += inTheWay.length;
          skippedDates.push(date);
          if (firstInTheWay.length === 0) firstInTheWay = inTheWay;
          continue;
        }
        made.push(
          await tx.timeBlock.create({
            data: {
              locationId,
              staffId: input.staffId,
              startAt: new Date(start),
              endAt: new Date(end),
              reason: input.reason ?? null,
              seriesId,
              createdByUserId: userId,
            },
          }),
        );
      }
      if (!made.length && !affected) throw slotTaken();
      if (made.length === 0) throw appointmentsInTheWay(firstInTheWay, mayCount ? affected : null);
      return made;
    });
    return { seriesId, items: blocks.map((b) => toResponse(b, location)), skippedDates };
  }

  /** Removes the blocks of a series that have not ended yet; past ones stay as they were. */
  async removeSeries(
    m: MembershipContext,
    userId: string,
    locationId: string,
    seriesId: string,
  ): Promise<void> {
    await this.access.readable(m, locationId);
    const now = new Date();
    const rows = await this.prisma.timeBlock.findMany({
      where: { seriesId, locationId, deletedAt: null },
      select: { id: true, version: true, staffId: true, endAt: true },
    });
    if (!rows.length) throw notFound('Time block');
    const pending = rows.filter((row) => row.endAt > now);
    const targets = pending.length ? pending : rows;
    const visible = await this.visibleStaffIds(m, userId, locationId);
    for (const staffId of new Set(targets.map((row) => row.staffId))) {
      if (visible && staffId !== null && !visible.includes(staffId)) throw notFound('Time block');
      await this.assertMayBlock(m, userId, locationId, staffId);
    }
    if (!pending.length) return;
    // Roll back the entire removal if a day changed hands during the permission check.
    await this.prisma.$transaction(async (tx) => {
      const result = await tx.timeBlock.updateMany({
        where: {
          seriesId,
          locationId,
          deletedAt: null,
          OR: pending.map(({ id, version }) => ({ id, version })),
        },
        data: { deletedAt: now, version: { increment: 1 } },
      });
      if (result.count !== pending.length) throw versionConflict();
    });
  }

  async update(
    m: MembershipContext,
    userId: string,
    locationId: string,
    blockId: string,
    input: UpdateBlockInput,
  ): Promise<TimeBlockResponse> {
    const location = await this.access.readable(m, locationId);
    const current = await this.findVisible(m, userId, locationId, blockId);
    await this.assertMayBlock(m, userId, locationId, current.staffId);
    const staffId = input.staffId === undefined ? current.staffId : input.staffId;
    if (staffId !== current.staffId) await this.assertMayBlock(m, userId, locationId, staffId);
    const start = input.start ?? current.startAt.getTime();
    const end = input.end ?? current.endAt.getTime();
    if (!blockRange({ start, end })) {
      throw new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'end must be after start');
    }
    const mayCount = await this.maySeeVisits(m, userId, locationId, staffId);
    const block = await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, location, staffId);
      const takesNewTime =
        staffId !== current.staffId ||
        start < current.startAt.getTime() ||
        end > current.endAt.getTime();
      if (takesNewTime && (await this.busyElsewhere(tx, location, staffId, start, end)))
        throw slotTaken();
      if (!input.allowAppointments) {
        // Visits this block already covers were agreed to before: only new ones are in the way.
        const ids = await this.inTheWay(tx, location, staffId, start, end, current);
        if (ids.length > 0) throw appointmentsInTheWay(ids, mayCount ? ids.length : null);
      }
      const result = await tx.timeBlock.updateMany({
        where: { id: blockId, version: input.version, deletedAt: null },
        data: {
          staffId,
          startAt: new Date(start),
          endAt: new Date(end),
          ...(input.reason !== undefined ? { reason: input.reason } : {}),
          version: { increment: 1 },
        },
      });
      if (result.count !== 1) throw versionConflict();
      return tx.timeBlock.findUniqueOrThrow({ where: { id: blockId } });
    });
    return toResponse(block, location);
  }

  /** Kept as deleted, so calendars that ask "what changed" learn about it. */
  async remove(
    m: MembershipContext,
    userId: string,
    locationId: string,
    blockId: string,
  ): Promise<void> {
    await this.access.readable(m, locationId);
    const current = await this.findVisible(m, userId, locationId, blockId);
    await this.assertMayBlock(m, userId, locationId, current.staffId);
    const result = await this.prisma.timeBlock.updateMany({
      where: { id: blockId, deletedAt: null },
      data: { deletedAt: new Date(), version: { increment: 1 } },
    });
    if (result.count !== 1) throw notFound('Time block');
  }

  // ── Helpers ───────────────────────────────────────────

  /** The staff member's calendar lock, or the whole location's for a location-wide block. */
  private async lock(
    tx: Prisma.TransactionClient,
    location: Location,
    staffId: string | null,
  ): Promise<void> {
    if (staffId) {
      const staff = await tx.staffMember.findFirst({
        where: { id: staffId, locationId: location.id, active: true },
      });
      if (!staff) throw notFound('Staff member');
      await lockStaff(tx, staffId);
    } else {
      await lockLocation(tx, location.id);
      await tx.$executeRaw`
        SELECT pg_advisory_xact_lock(hashtextextended(calendar_person_id::text, 0))
        FROM staff_member WHERE location_id = ${location.id}::uuid AND calendar_person_id IS NOT NULL
        ORDER BY calendar_person_id`;
    }
  }

  // Local consent to cover a visit never overrides another branch's calendar.
  private busyElsewhere(
    tx: Prisma.TransactionClient,
    location: Location,
    staffId: string | null,
    start: number,
    end: number,
  ) {
    return linkedBusy(
      tx,
      staffId ? { staffId } : { locationId: location.id },
      new Date(start),
      new Date(end),
    );
  }

  /** Live appointments (confirmed, or held and not expired) overlapping the time. */
  private async inTheWay(
    tx: Prisma.TransactionClient,
    location: Location,
    staffId: string | null,
    start: number,
    end: number,
    covering?: Pick<TimeBlock, 'staffId' | 'startAt' | 'endAt'>,
  ): Promise<string[]> {
    const rows = await tx.appointment.findMany({
      where: {
        locationId: location.id,
        ...(staffId ? { staffId } : {}),
        startAt: { lt: new Date(end) },
        blockedUntil: { gt: new Date(start) },
        OR: [
          { status: { in: BUSY_STATUSES } },
          { status: 'held', holdExpiresAt: { gt: new Date() } },
        ],
        ...(covering
          ? {
              NOT: {
                ...(covering.staffId ? { staffId: covering.staffId } : {}),
                startAt: { lt: covering.endAt },
                blockedUntil: { gt: covering.startAt },
              },
            }
          : {}),
      },
      select: { id: true },
      orderBy: { startAt: 'asc' },
    });
    return rows.map((a) => a.id);
  }

  private async ownStaffIds(userId: string, locationId: string): Promise<string[]> {
    const own = await this.prisma.staffMember.findMany({
      where: { locationId, userId },
      select: { id: true },
    });
    return own.map((s) => s.id);
  }

  /** null = every block of the location is visible. */
  private async visibleStaffIds(
    m: MembershipContext,
    userId: string,
    locationId: string,
  ): Promise<string[] | null> {
    if (m.role !== 'staff' || m.permissions.viewAllAppointments) return null;
    return this.ownStaffIds(userId, locationId);
  }

  /** The same visits the person sees in the calendar: how many are in the way is no secret. */
  private async maySeeVisits(
    m: MembershipContext,
    userId: string,
    locationId: string,
    staffId: string | null,
  ): Promise<boolean> {
    const visible = await this.visibleStaffIds(m, userId, locationId);
    return visible === null || (staffId !== null && visible.includes(staffId));
  }

  private async assertMayBlock(
    m: MembershipContext,
    userId: string,
    locationId: string,
    staffId: string | null,
  ): Promise<void> {
    if (m.role !== 'staff') {
      await this.access.writable(m, locationId);
      return;
    }
    // Reception blocks a specialist's time like the rest of their calendar (not the whole salon's).
    if (m.permissions.frontDesk && staffId !== null) return;
    const own = await this.ownStaffIds(userId, locationId);
    const mayBlockThis = staffId !== null && own.includes(staffId);
    if (!mayBlockThis || !m.permissions.blockOwnTime) throw forbidden();
  }

  private async findVisible(
    m: MembershipContext,
    userId: string,
    locationId: string,
    blockId: string,
  ): Promise<TimeBlock> {
    const block = await this.prisma.timeBlock.findFirst({
      where: { id: blockId, locationId, deletedAt: null },
    });
    if (!block) throw notFound('Time block');
    const visible = await this.visibleStaffIds(m, userId, locationId);
    if (visible && block.staffId !== null && !visible.includes(block.staffId)) {
      throw notFound('Time block');
    }
    return block;
  }
}

export function toResponse(b: TimeBlock, location: Location): TimeBlockResponse {
  const local = instantToLocal(b.startAt.getTime(), location.timezone);
  return {
    id: b.id,
    locationId: b.locationId,
    staffId: b.staffId,
    start: b.startAt.toISOString(),
    end: b.endAt.toISOString(),
    date: local.date,
    time: local.time,
    reason: b.reason,
    seriesId: b.seriesId,
    version: b.version,
    deleted: b.deletedAt !== null,
    updatedAt: b.updatedAt.toISOString(),
  };
}
