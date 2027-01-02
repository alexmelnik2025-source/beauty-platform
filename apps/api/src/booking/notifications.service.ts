import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { notFound } from '../common/app-exception';
import { Prisma } from '../generated/prisma/client';
import type {
  NotificationData,
  NotificationResponse,
  NOTIFICATION_TYPES,
  OpenVisitsResponse,
} from '../common/system.responses';
import { activeMembership, activeMembershipSql } from '../organizations/membership-access';
import { mayViewEarnings, membershipPermissions } from '../organizations/permissions';
import { PrismaService } from '../prisma/prisma.service';
import { instantToLocal, zonedToInstant } from '../scheduling/time';
import { alertMembership } from '../staff-alerts/alert-membership';
import { ORDER_WORDS } from '../staff-alerts/staff-alert-texts';
import { openVisitWhere } from '../staff-alerts/open-visits';

/** Appointment events that people in the salon are told about. */
const KINDS = {
  confirmed: 'appointment.booked',
  created: 'appointment.created',
  rescheduled: 'appointment.rescheduled',
  cancelled: 'appointment.cancelled',
  product_added: 'appointment.product_added',
} as const satisfies Record<string, (typeof NOTIFICATION_TYPES)[number]>;

export const notificationFilterSchema = z.object({
  organizationId: z.uuid().optional(),
  locationId: z.uuid().optional(),
});
export type NotificationFilter = z.infer<typeof notificationFilterSchema>;

export const listNotificationsSchema = notificationFilterSchema.extend({
  unreadOnly: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  /** Id of the last notification of the previous page (newest first). */
  before: z.uuid().optional(),
});
export type ListNotificationsQuery = z.infer<typeof listNotificationsSchema>;

export const openVisitsQuerySchema = z.object({
  locationId: z.uuid(),
  limit: z.coerce.number().int().min(1).max(1000).default(100),
});
export type OpenVisitsQuery = z.infer<typeof openVisitsQuerySchema>;

export const markReadSchema = z.union([
  notificationFilterSchema.extend({ ids: z.array(z.uuid()).min(1).max(100) }),
  notificationFilterSchema.extend({ all: z.literal(true) }),
]);
export type MarkReadInput = z.infer<typeof markReadSchema>;

export type { NotificationResponse } from '../common/system.responses';

/**
 * The in-app notification feed. Rows are written inside the transaction of the
 * change itself, so a notification exists exactly when the change does.
 * Who is told:
 * - the staff member whose calendar the appointment is in (also the previous one after a move);
 * - for changes made by the client (online booking, cancel or move by link): also the
 *   owners and the managers of the location;
 * - never the person who made the change.
 * NB-2: a client who adds a product to a visit already booked ("Dodaj produkt do wizyty" in
 * "Moje wizyty" or on the visit link) is a change by the client too: the staff member, the owners
 * and the managers see what to put aside (`onClientProductAdded`).
 */
@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  async onAppointmentEvent(
    tx: Prisma.TransactionClient,
    appointmentId: string,
    event: string,
    actorUserId: string | null,
    previousStaffId?: string,
    added?: string[],
  ): Promise<void> {
    const type = KINDS[event as keyof typeof KINDS];
    if (!type) return;
    const appointment = await tx.appointment.findUniqueOrThrow({
      where: { id: appointmentId },
      include: {
        location: true,
        service: { select: { name: true } },
        staff: { select: { id: true, displayName: true, userId: true, active: true } },
        customer: { select: { name: true } },
      },
    });
    const orgId = appointment.location.organizationId;

    const pickup = type === 'appointment.product_added' && appointment.status === 'completed';
    const staffUserIds = new Set<string>();
    if (appointment.staff.userId && (!pickup || appointment.staff.active))
      staffUserIds.add(appointment.staff.userId);
    if (previousStaffId && previousStaffId !== appointment.staffId) {
      const previous = await tx.staffMember.findUnique({ where: { id: previousStaffId } });
      if (previous?.userId) staffUserIds.add(previous.userId);
    }
    const byClient = actorUserId === null;
    const members = await tx.membership.findMany({
      where: {
        ...activeMembership({ organizationId: orgId }),
        OR: [
          { userId: { in: [...staffUserIds] } },
          ...(byClient
            ? [
                { role: 'owner' as const },
                {
                  role: 'manager' as const,
                  locations: { some: { locationId: appointment.locationId } },
                },
              ]
            : []),
        ],
      },
      select: { userId: true, user: pickup && { select: { locale: true } } },
    });
    const recipients = members.filter((member) => member.userId !== actorUserId);
    if (recipients.length === 0) return;

    const local = instantToLocal(appointment.startAt.getTime(), appointment.location.timezone);
    // "Dodaj produkt do wizyty": products the client chose while booking online, to put aside.
    const products =
      added ??
      (type === 'appointment.booked'
        ? (
            await tx.productReservation.findMany({
              where: { appointmentId, status: 'reserved', afterVisitPickup: false },
              select: { name: true, quantity: true },
              orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            })
          ).map((p) => `${p.name} ×${p.quantity}`)
        : []);
    const data: NotificationData = {
      locationId: appointment.locationId,
      start: appointment.startAt.toISOString(),
      date: local.date,
      time: local.time,
      serviceName: appointment.service.name,
      staffName: appointment.staff.displayName,
      customerName: appointment.customer?.name ?? null,
      by: byClient ? 'client' : 'salon',
      ...(products.length ? { products } : {}),
    };
    await tx.notification.createMany({
      data: recipients.map(({ userId, user }) => ({
        userId,
        organizationId: orgId,
        type,
        appointmentId,
        data: pickup
          ? {
              ...data,
              products: products.map(
                (product) => ORDER_WORDS[user.locale].pickup + ' · ' + product,
              ),
            }
          : data,
      })),
    });
  }

  /** NB-2: the client put `quantity` of `productName` aside for a visit already booked. */
  async onClientProductAdded(
    tx: Prisma.TransactionClient,
    appointmentId: string,
    productName: string,
    quantity: number,
  ): Promise<void> {
    await this.onAppointmentEvent(tx, appointmentId, 'product_added', null, undefined, [
      `${productName} ×${quantity}`,
    ]);
  }

  /**
   * locationId lives in the JSON snapshot. Check it against current access in the
   * read/update itself, before pagination, including for callers without filters.
   */
  private async feedWhere(userId: string, { organizationId, locationId }: NotificationFilter) {
    // A linked specialist also receives their own appointment events without a
    // location assignment (as in mayStillBeTold), but no other salon alerts.
    const assigned = Prisma.sql`m.role = 'owner' OR ml.location_id IS NOT NULL`;
    const salons = Prisma.sql`
      FROM membership m
      JOIN location l ON l.organization_id = m.organization_id
      LEFT JOIN membership_location ml ON ml.membership_id = m.id AND ml.location_id = l.id
      LEFT JOIN staff_member s ON s.location_id = l.id AND s.user_id = m.user_id AND s.active
      WHERE m.user_id = ${userId}::uuid AND ${activeMembershipSql}
        AND (${assigned} OR s.id IS NOT NULL)
        ${organizationId ? Prisma.sql`AND m.organization_id = ${organizationId}::uuid` : Prisma.empty}
        ${locationId ? Prisma.sql`AND l.id = ${locationId}::uuid` : Prisma.empty}`;

    let news = Prisma.empty;
    if (locationId) {
      const [location] = await this.prisma.$queryRaw<{ timezone: string }[]>`
        SELECT l.timezone ${salons}`;
      if (!location) throw notFound('Location');
      const today = instantToLocal(Date.now(), location.timezone).date;
      news = Prisma.sql`AND n.type <> 'visits.unclosed'
        AND (n.type <> 'summary.morning' OR n.data->>'date' = ${today})`;
    }

    // A stored statement can outlive the permission that allowed it to be sent.
    const memberships = await this.prisma.membership.findMany({
      where: organizationId
        ? { userId, ...activeMembership({ organizationId }) }
        : activeMembership({ userId }),
      include: { staffCategory: true },
    });
    if (organizationId && !memberships.length) throw notFound('Organization');
    const allowed = memberships
      .filter((m) => mayViewEarnings(m.role, membershipPermissions(m)))
      .map((m) => m.id);
    const statementAccess = allowed.length
      ? Prisma.sql`m.id::text IN (${Prisma.join(allowed)})`
      : Prisma.sql`FALSE`;

    return Prisma.sql`n.user_id = ${userId}::uuid ${news}
      AND EXISTS (
        SELECT 1 ${salons}
          AND m.organization_id = n.organization_id AND l.id::text = n.data->>'locationId'
          AND (n.type NOT IN ('review.new', 'review.private') OR m.role IN ('owner', 'manager'))
          AND (n.type <> 'statement.monthly' OR ${statementAccess})
          AND (${assigned} OR n.type IN (${Prisma.join(Object.values(KINDS))}))
      )`;
  }

  async list(userId: string, query: ListNotificationsQuery): Promise<NotificationResponse[]> {
    const where = await this.feedWhere(userId, query);
    const rows = await this.prisma.$queryRaw<
      (Omit<NotificationResponse, 'createdAt'> & { createdAt: Date })[]
    >`
      SELECT n.id, n.organization_id AS "organizationId", n.type, n.appointment_id AS "appointmentId",
             n.data, n.read_at IS NOT NULL AS "read", n.created_at AS "createdAt"
      FROM notification n WHERE ${where}
        ${query.unreadOnly ? Prisma.sql`AND n.read_at IS NULL` : Prisma.empty}
        ${query.before ? Prisma.sql`AND n.id < ${query.before}::uuid` : Prisma.empty}
      ORDER BY n.id DESC LIMIT ${query.limit}`;
    return rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }));
  }

  async unreadCount(userId: string, filter: NotificationFilter = {}): Promise<{ unread: number }> {
    const where = await this.feedWhere(userId, filter);
    const [result] = await this.prisma.$queryRaw<{ unread: number }[]>`
      SELECT count(*)::int AS unread FROM notification n WHERE ${where} AND n.read_at IS NULL`;
    return result!;
  }

  /** The days of the person's visits.unclosed rows, with what is open there now. */
  async openVisits(userId: string, query: OpenVisitsQuery): Promise<OpenVisitsResponse> {
    const { locationId, limit } = query;
    const location = await this.prisma.location.findUnique({
      where: { id: locationId },
      select: { organizationId: true, timezone: true },
    });
    const member =
      location &&
      (await this.prisma.membership.findFirst({
        where: { userId, ...alertMembership(location.organizationId, locationId) },
        select: { role: true },
      }));
    if (!location || !member) throw notFound('Location');
    const reminded = await this.prisma.$queryRaw<{ date: string }[]>`
      SELECT DISTINCT data->>'date' AS date FROM notification
      WHERE user_id = ${userId}::uuid AND type = 'visits.unclosed'
        AND data->>'locationId' = ${locationId}
      ORDER BY date`;
    if (reminded.length === 0) return { total: 0, days: [], visits: [] };
    const dates = new Set(reminded.map((row) => row.date));
    const { timezone } = location;
    const now = new Date();
    const open = openVisitWhere(now);
    const rows = await this.prisma.appointment.findMany({
      where: {
        ...open,
        locationId,
        startAt: { ...open.startAt, gte: new Date(zonedToInstant(reminded[0]!.date, 0, timezone)) },
        ...(member.role === 'staff' ? { staff: { userId } } : {}),
      },
      select: { id: true, startAt: true },
      orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
    });
    const byDay = new Map<string, { id: string; time: string }[]>();
    for (const { id, startAt } of rows) {
      const { date, time } = instantToLocal(startAt.getTime(), timezone);
      if (!dates.has(date)) continue;
      const day = byDay.get(date);
      if (day) day.push({ id, time });
      else byDay.set(date, [{ id, time }]);
    }
    const days = [...byDay].reverse();
    const listed = days
      .flatMap(([date, visits]) => visits.map((visit) => ({ ...visit, date })))
      .slice(0, limit);
    const details = await this.prisma.appointment.findMany({
      where: { id: { in: listed.map((visit) => visit.id) } },
      select: {
        id: true,
        staff: { select: { displayName: true } },
        service: { select: { name: true } },
        customer: { select: { name: true } },
      },
    });
    const detail = new Map(details.map((row) => [row.id, row]));
    return {
      total: days.reduce((sum, [, visits]) => sum + visits.length, 0),
      days: days.map(([date, visits]) => ({ date, count: visits.length })),
      visits: listed.flatMap(({ id, date, time }) => {
        const row = detail.get(id);
        if (!row) return [];
        return {
          appointmentId: id,
          date,
          time,
          staffName: row.staff.displayName,
          serviceName: row.service.name,
          customerName: row.customer?.name ?? null,
        };
      }),
    };
  }

  async markRead(userId: string, input: MarkReadInput): Promise<{ updated: number }> {
    const where = await this.feedWhere(userId, input);
    const ids = 'ids' in input ? Prisma.sql`AND n.id = ANY(${input.ids}::uuid[])` : Prisma.empty;
    const updated = await this.prisma.$executeRaw`
      UPDATE notification n SET read_at = NOW()
      WHERE ${where} AND n.read_at IS NULL ${ids}`;
    return { updated };
  }
}
