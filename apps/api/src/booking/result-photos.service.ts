import { createHash } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { AppException, forbidden, notFound } from '../common/app-exception';
import { IDEMPOTENCY_KEY } from '../common/idempotency.interceptor';
import type { MembershipContext } from '../common/request-context';
import { Prisma, type ResultPhoto } from '../generated/prisma/client';
import { activeMembership } from '../organizations/membership-access';
import { membershipPermissions, worksWithAllVisits } from '../organizations/permissions';
import { PrismaService } from '../prisma/prisma.service';
import { resizePhoto } from '../scheduling/photos.service';
import { AppointmentsService, mayReadColleagueHistory } from './appointments.service';
import { PhotoLinks } from './photo-links';
import { visibleCustomers } from './customer-visibility';
import type {
  CustomerPhotosResponse,
  ResultPhotoListResponse,
  ResultPhotoResponse,
} from './visit-photos.responses';

export const MAX_RESULT_PHOTOS = 6;
/** Two years of weekly visits with photos: the newest are shown. */
const MAX_CUSTOMER_PHOTOS = 600;
const fields = {
  id: true,
  label: true,
  contentType: true,
  sizeBytes: true,
  consentAt: true,
} as const;
type PhotoRow = Pick<ResultPhoto, keyof typeof fields>;

// Use the same calendar-month deadline for uploads, lists, signed links and the hourly purge.
// The current visit may still be in progress. Only a completed return visit extends retention.
const eligible = (now: Date) => Prisma.sql`
  a.status IN ('confirmed', 'completed') AND a.result_photos_revoked_at IS NULL
  AND c.anonymized_at IS NULL
  AND (a.end_at + interval '24 months' > ${now} OR EXISTS (
    SELECT 1 FROM appointment later WHERE later.customer_id = c.id
      AND later.status = 'completed' AND later.start_at <= ${now}
      AND later.end_at + interval '24 months' > ${now}
  ))`;

const retained = (now: Date) => Prisma.sql`EXISTS (
  SELECT 1 FROM appointment a JOIN customer c ON c.id = a.customer_id
  WHERE a.id = p.appointment_id AND c.id = p.customer_id AND ${eligible(now)}
)`;

@Injectable()
export class ResultPhotosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly appointments: AppointmentsService,
    private readonly links: PhotoLinks,
  ) {}

  async add(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
    req: Request,
  ): Promise<ResultPhotoResponse> {
    const visit = await this.appointments.changeable(m, userId, locationId, appointmentId);
    const { label, consent } = req.query;
    if (consent !== 'true') {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'PHOTO_CONSENT_REQUIRED',
        'Confirm the client agreed to the photo',
      );
    }
    const key = req.header('idempotency-key');
    if (
      (label !== 'before' && label !== 'after') ||
      (key !== undefined && !IDEMPOTENCY_KEY.test(key))
    ) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'Invalid photo label or Idempotency-Key',
      );
    }
    if (!visit.customerId) throw notFound('Customer');
    const customerId = visit.customerId;
    // Strip even unrecognized metadata or trailing bytes from small phone pictures.
    const image = await resizePhoto(req, 1600);
    const contentHash = createHash('sha256').update(label).update(image.data).digest('hex');
    // Keep retries local to this visit. Never cache a signed URL or bypass a fresh access check.
    const requestKey = key ? `${userId}:${key}` : contentHash;
    const photo = await this.prisma.$transaction(async (tx) => {
      // Read the body before taking locks. Serialize with revocation and check the visit again
      // after waiting, including any reassignment or erasure while the upload was in flight.
      // Erasure locks completed appointments first, but the client first for open visits.
      if (visit.status === 'confirmed') {
        await tx.$executeRaw`SELECT id FROM customer WHERE id = ${customerId}::uuid FOR KEY SHARE`;
      }
      await tx.$executeRaw`SELECT id FROM appointment WHERE id = ${visit.id}::uuid FOR NO KEY UPDATE`;
      const [allowed] = await tx.$queryRaw<{ staffUserId: string | null }[]>`
        SELECT s.user_id AS "staffUserId" FROM appointment a
        JOIN customer c ON c.id = a.customer_id JOIN staff_member s ON s.id = a.staff_id
        WHERE a.id = ${visit.id}::uuid AND a.location_id = ${locationId}::uuid
          AND a.staff_id = ${visit.staffId}::uuid AND a.version = ${visit.version}
          AND c.id = ${customerId}::uuid AND c.organization_id = ${m.organizationId}::uuid
          AND ${eligible(new Date())}
        FOR KEY SHARE OF c`;
      if (!allowed)
        throw new AppException(
          HttpStatus.CONFLICT,
          'RESULT_PHOTOS_UNAVAILABLE',
          'The visit changed or no longer accepts photos',
        );
      const member = await tx.membership.findFirst({
        where: {
          id: m.membershipId,
          userId,
          role: m.role,
          ...activeMembership({ organizationId: m.organizationId }),
          ...(m.role === 'owner' ? {} : { locations: { some: { locationId } } }),
        },
        include: { staffCategory: true },
      });
      if (!member) throw notFound('Organization');
      if (member.role === 'staff') {
        const rights = membershipPermissions(member);
        const own = allowed.staffUserId === userId;
        if (!(own ? rights.changeOwnAppointments : worksWithAllVisits(rights))) throw forbidden();
      }
      const rows = await tx.resultPhoto.findMany({
        where: { appointmentId: visit.id },
        select: { ...fields, requestKey: true, contentHash: true },
      });
      const previous = rows.find((p) => p.requestKey === requestKey);
      if (previous) {
        if (previous.contentHash !== contentHash) {
          throw new AppException(
            HttpStatus.UNPROCESSABLE_ENTITY,
            'IDEMPOTENCY_KEY_REUSED',
            'This key was used for another photo',
          );
        }
        return previous;
      }
      if (rows.length >= MAX_RESULT_PHOTOS) {
        throw new AppException(
          HttpStatus.CONFLICT,
          'TOO_MANY_PHOTOS',
          'At most six result photos per visit',
        );
      }
      return tx.resultPhoto.create({
        data: {
          appointmentId: visit.id,
          customerId,
          label,
          createdById: userId,
          contentHash,
          requestKey,
          ...image,
        },
        select: fields,
      });
    });
    return this.response(photo);
  }

  async list(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
  ): Promise<ResultPhotoListResponse> {
    const visit = await this.appointments.visible(m, userId, locationId, appointmentId);
    const rows = await this.prisma.$queryRaw<PhotoRow[]>`
      SELECT p.id, p.label, p.content_type AS "contentType", p.size_bytes AS "sizeBytes", p.consent_at AS "consentAt"
      FROM result_photo p WHERE p.appointment_id = ${visit.id}::uuid AND ${retained(new Date())}
      ORDER BY p.consent_at, p.id`;
    return { items: rows.map((row) => this.response(row)) };
  }

  /**
   * N11: the photos of one client by visits, for the card of the client at this location. Visits of
   * colleagues only with the rights to the history and the notes, as for the last visit (N06).
   */
  async listForCustomer(
    m: MembershipContext,
    userId: string,
    locationId: string,
    customerId: string,
  ): Promise<CustomerPhotosResponse> {
    const scope = await this.appointments.visitScope(m, userId, locationId);
    const customer = await this.prisma.customer.findFirst({
      where: { AND: [visibleCustomers(m, userId), { id: customerId }] },
      select: { id: true },
    });
    if (!customer) throw notFound('Customer');
    const everyone = scope.staffIds === null && mayReadColleagueHistory(m);
    const rows = await this.prisma.$queryRaw<
      (PhotoRow & {
        appointmentId: string;
        startAt: Date;
        serviceId: string;
        serviceName: string;
        staffId: string;
        staffName: string;
      })[]
    >`
      SELECT p.id, p.label, p.content_type AS "contentType", p.size_bytes AS "sizeBytes",
        p.consent_at AS "consentAt", v.id AS "appointmentId", v.start_at AS "startAt",
        sv.id AS "serviceId", sv.name AS "serviceName",
        st.id AS "staffId", st.display_name AS "staffName"
      FROM result_photo p JOIN appointment v ON v.id = p.appointment_id
      JOIN service sv ON sv.id = v.service_id JOIN staff_member st ON st.id = v.staff_id
      WHERE p.customer_id = ${customer.id}::uuid AND v.location_id = ${locationId}::uuid
        AND (${everyone} OR st.user_id = ${userId}::uuid) AND ${retained(new Date())}
      ORDER BY v.start_at DESC, v.id, p.consent_at, p.id LIMIT ${MAX_CUSTOMER_PHOTOS}`;
    const visits = new Map<string, CustomerPhotosResponse['visits'][number]>();
    for (const row of rows) {
      const visit = visits.get(row.appointmentId) ?? {
        appointmentId: row.appointmentId,
        start: row.startAt.toISOString(),
        service: { id: row.serviceId, name: row.serviceName },
        staff: { id: row.staffId, displayName: row.staffName },
        mayChange: scope.mayChange(row.staffId),
        photos: [],
      };
      visit.photos.push(this.response(row));
      visits.set(row.appointmentId, visit);
    }
    return { visits: [...visits.values()] };
  }

  async revoke(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
  ): Promise<void> {
    const visit = await this.appointments.changeable(m, userId, locationId, appointmentId);
    await this.prisma.$transaction(async (tx) => {
      // Keep the withdrawal on the visit so a delayed retry cannot recreate the pictures.
      const changed = await tx.$executeRaw`
        UPDATE appointment SET result_photos_revoked_at = coalesce(result_photos_revoked_at, now())
        WHERE id = ${visit.id}::uuid AND location_id = ${locationId}::uuid
          AND staff_id = ${visit.staffId}::uuid AND customer_id = ${visit.customerId}::uuid`;
      if (!changed) throw notFound('Appointment');
      await tx.resultPhoto.deleteMany({ where: { appointmentId: visit.id } });
    });
  }

  async file(id: string, exp: string, sig: string) {
    this.links.verify('result-photo', id, exp, sig);
    const [photo] = await this.prisma.$queryRaw<Pick<ResultPhoto, 'contentType' | 'data'>[]>`
      SELECT p.content_type AS "contentType", p.data FROM result_photo p
      WHERE p.id = ${id}::uuid AND ${retained(new Date())}`;
    if (!photo) throw notFound('Photo');
    return photo;
  }

  purge(now: number): Promise<number> {
    return this.prisma.$executeRaw`DELETE FROM result_photo p WHERE NOT ${retained(new Date(now))}`;
  }

  private response(p: PhotoRow): ResultPhotoResponse {
    return {
      id: p.id,
      label: p.label as ResultPhotoResponse['label'],
      contentType: p.contentType,
      sizeBytes: p.sizeBytes,
      createdAt: p.consentAt.toISOString(),
      url: this.links.url('result-photo', p.id),
    };
  }
}
