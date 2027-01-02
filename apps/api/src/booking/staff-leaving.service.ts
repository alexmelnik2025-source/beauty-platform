import { HttpStatus, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AppException, forbidden, notFound } from '../common/app-exception';
import { AuditService } from '../common/audit.service';
import { responseSchema } from '../common/openapi';
import type { MembershipContext } from '../common/request-context';
import type { Prisma } from '../generated/prisma/client';
import { InvitationsService } from '../organizations/invitations.service';
import { LocationAccessService } from '../organizations/location-access.service';
import { invitationSchema } from '../organizations/team.responses';
import { PrismaService } from '../prisma/prisma.service';
import { portfolioSchema, workFields, workPhoto } from '../scheduling/profile-photos.schemas';
import { lockStaff, versionConflict } from './appointment-writer';
import { AppointmentsService } from './appointments.service';
import { rescheduleSchema } from './booking.schemas';

export const leavingSummarySchema = responseSchema(
  'StaffLeavingSummary',
  z.strictObject({
    version: z.number().int(),
    futureVisitCount: z.number().int(),
    futureVisits: z.array(
      z.strictObject({
        id: z.string(),
        version: z.number().int(),
        start: z.string(),
        end: z.string(),
        serviceId: z.string(),
        serviceName: z.string(),
      }),
    ),
    workCount: z.number().int(),
    works: portfolioSchema,
    pendingInvitations: z
      .array(invitationSchema.pick({ id: true, email: true, role: true, expiresAt: true }))
      .optional(),
  }),
);

export const transferVisitSchema = z.strictObject({
  version: rescheduleSchema.shape.version,
  toStaffId: z.uuid(),
  start: rescheduleSchema.shape.start.optional(),
});
export type TransferVisitInput = z.infer<typeof transferVisitSchema>;

export const finishLeavingSchema = z.strictObject({
  version: z.number().int().positive(),
  portfolio: z.enum(['keep', 'delete']).default('keep'),
});
export type FinishLeavingInput = z.infer<typeof finishLeavingSchema>;

const upcoming = (locationId: string, staffId: string) => ({
  locationId,
  staffId,
  status: 'confirmed' as const,
  startAt: { gt: new Date() },
});

@Injectable()
export class StaffLeavingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
    private readonly appointments: AppointmentsService,
    private readonly invitations: InvitationsService,
    private readonly audit: AuditService,
  ) {}

  private async target(
    db: Prisma.TransactionClient,
    m: MembershipContext,
    locationId: string,
    staffId: string,
  ) {
    const staff = await db.staffMember.findFirst({
      where: { id: staffId, locationId },
      select: {
        id: true,
        version: true,
        userId: true,
        leftAt: true,
        user: {
          select: {
            memberships: {
              where: { organizationId: m.organizationId },
              select: { role: true },
            },
          },
        },
      },
    });
    if (!staff) throw notFound('Staff member');
    const member = staff.user?.memberships[0];
    if (member?.role === 'owner' || (member?.role === 'manager' && m.role !== 'owner'))
      throw forbidden();
    return staff;
  }

  async summary(
    m: MembershipContext,
    locationId: string,
    staffId: string,
  ): Promise<z.infer<typeof leavingSummarySchema>> {
    await this.access.writable(m, locationId);
    const staff = await this.target(this.prisma, m, locationId, staffId);
    const [visits, photos, invitations] = await Promise.all([
      this.prisma.appointment.findMany({
        where: upcoming(locationId, staffId),
        select: {
          id: true,
          version: true,
          startAt: true,
          endAt: true,
          serviceId: true,
          service: { select: { name: true } },
        },
        orderBy: { startAt: 'asc' },
      }),
      this.prisma.photo.findMany({
        where: { locationId, artistId: staffId },
        select: workFields,
        orderBy: { createdAt: 'asc' },
      }),
      m.role === 'owner' && staff.userId
        ? this.prisma.invitation.findMany({
            where: {
              organizationId: m.organizationId,
              invitedByUserId: staff.userId,
              acceptedAt: null,
              revokedAt: null,
              expiresAt: { gt: new Date() },
            },
            select: { id: true, email: true, role: true, expiresAt: true },
            orderBy: { createdAt: 'desc' },
          })
        : [],
    ]);
    return {
      version: staff.version,
      futureVisitCount: visits.length,
      futureVisits: visits.map(({ startAt, endAt, service, ...visit }) => ({
        ...visit,
        start: startAt.toISOString(),
        end: endAt.toISOString(),
        serviceName: service.name,
      })),
      workCount: photos.length,
      works: photos.map(workPhoto),
      ...(m.role === 'owner'
        ? {
            pendingInvitations: invitations.map((i) => ({
              ...i,
              expiresAt: i.expiresAt.toISOString(),
            })),
          }
        : {}),
    };
  }

  async transfer(
    m: MembershipContext,
    actorUserId: string,
    locationId: string,
    staffId: string,
    appointmentId: string,
    input: TransferVisitInput,
  ) {
    await this.access.writable(m, locationId);
    const staff = await this.target(this.prisma, m, locationId, staffId);
    const visit = await this.prisma.appointment.findFirst({
      where: { id: appointmentId, ...upcoming(locationId, staffId) },
      select: { startAt: true, version: true },
    });
    if (!visit) throw notFound('Appointment');
    if (input.version !== visit.version) throw versionConflict();
    if (input.toStaffId.toLowerCase() === staff.id)
      throw new AppException(409, 'SAME_STAFF', 'Choose another specialist');
    await this.appointments.reschedule(m, actorUserId, locationId, appointmentId, {
      version: input.version,
      staffId: input.toStaffId,
      start: input.start ?? +visit.startAt,
      allowOutsideHours: false,
    });
  }

  async finish(
    m: MembershipContext,
    actorUserId: string,
    locationId: string,
    staffId: string,
    input: FinishLeavingInput,
  ) {
    await this.access.writable(m, locationId);
    await this.prisma.$transaction(async (tx) => {
      await lockStaff(tx, staffId);
      const staff = await this.target(tx, m, locationId, staffId);
      const conflict = () =>
        new AppException(409, 'VERSION_CONFLICT', 'Reload the departure summary');
      if (staff.leftAt || staff.version !== input.version) throw conflict();

      // A confirmation either wins this row lock and is counted below, or finds an expired hold.
      // A refusal rolls back the release as well as all other changes.
      await tx.appointment.updateMany({
        where: { locationId, staffId, status: 'held' },
        data: { status: 'expired' },
      });
      const futureVisitCount = await tx.appointment.count({ where: upcoming(locationId, staffId) });
      if (futureVisitCount)
        throw new AppException(
          HttpStatus.CONFLICT,
          'STAFF_HAS_UPCOMING_VISITS',
          'Transfer future visits before leaving',
          undefined,
          { futureVisitCount },
        );

      await this.invitations.closeStaffAccess(
        tx,
        m,
        actorUserId,
        locationId,
        staffId,
        staff.userId,
      );
      const result = await tx.staffMember.updateMany({
        where: { id: staffId, locationId, version: input.version, userId: staff.userId },
        data: { active: false, leftAt: new Date(), userId: null, version: { increment: 1 } },
      });
      if (!result.count) throw conflict();
      const deleted =
        input.portfolio === 'delete'
          ? await tx.photo.deleteMany({ where: { locationId, artistId: staffId } })
          : null;
      await this.audit.record(
        {
          organizationId: m.organizationId,
          actorUserId,
          action: 'staff.left',
          entityType: 'staff_member',
          entityId: staffId,
          metadata: { locationId, portfolio: input.portfolio, deletedWorks: deleted?.count ?? 0 },
        },
        tx,
      );
    });
  }
}
