import { HttpStatus, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AppException, forbidden, notFound } from '../common/app-exception';
import { AuditService } from '../common/audit.service';
import { responseSchema } from '../common/openapi';
import type { MembershipContext } from '../common/request-context';
import type { Prisma } from '../generated/prisma/client';
import { LocationAccessService } from '../organizations/location-access.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  canOfferRebooking,
  CLIENT_NO_SHOW_REBOOK,
  type NoShowRebookPayload,
} from './no-show-offer';

export const rebookOfferSchema = responseSchema(
  'RebookOffer',
  z.strictObject({
    enabled: z
      .boolean()
      .describe('The salon switched «Wyślij propozycję nowego terminu» on (off by default)'),
    available: z
      .boolean()
      .describe('The visit is «Nie przyszedł» and the client has an e-mail address'),
    sentAt: z.string().nullable().describe('When it was sent; it goes at most once per visit'),
  }),
);
export type RebookOfferResponse = z.infer<typeof rebookOfferSchema>;

/**
 * AU-C8: «Wyślij propozycję nowego terminu» on a visit marked «Nie przyszedł». Owners and
 * managers for any visit, a specialist for their own. Queued as one e-mail per visit.
 */
@Injectable()
export class NoShowOfferService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
    private readonly audit: AuditService,
  ) {}

  async get(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
  ): Promise<RebookOfferResponse> {
    const visit = await this.visit(m, userId, locationId, appointmentId);
    const [settings, queued, available] = await Promise.all([
      this.prisma.staffAlertSettings.findUnique({ where: { locationId } }),
      this.prisma.notificationOutbox.findUnique({ where: { dedupeKey: key(appointmentId) } }),
      canOfferRebooking(this.prisma, visit),
    ]);
    return {
      enabled: settings?.noShowRebookOffer ?? false,
      available,
      sentAt: queued?.createdAt.toISOString() ?? null,
    };
  }

  async send(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
  ): Promise<RebookOfferResponse> {
    const state = await this.get(m, userId, locationId, appointmentId);
    if (!state.enabled) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'FEATURE_OFF',
        'The salon has not switched it on',
      );
    }
    if (!state.available) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'NOT_A_NO_SHOW',
        'Only for a visit marked «Nie przyszedł» whose client has an e-mail address',
      );
    }
    if (state.sentAt) {
      throw new AppException(HttpStatus.CONFLICT, 'ALREADY_SENT', 'It was already sent');
    }
    const payload: NoShowRebookPayload = { appointmentId };
    await this.prisma.$transaction(async (tx) => {
      const created = await tx.notificationOutbox.createMany({
        data: [
          {
            type: CLIENT_NO_SHOW_REBOOK,
            payload: payload as unknown as Prisma.InputJsonValue,
            dedupeKey: key(appointmentId),
          },
        ],
        skipDuplicates: true,
      });
      // Two taps at once: the second finds the key taken.
      if (created.count === 0) {
        throw new AppException(HttpStatus.CONFLICT, 'ALREADY_SENT', 'It was already sent');
      }
      await this.audit.record(
        {
          organizationId: m.organizationId,
          actorUserId: userId,
          action: 'appointment.rebook_offer_sent',
          entityType: 'appointment',
          entityId: appointmentId,
        },
        tx,
      );
    });
    return this.get(m, userId, locationId, appointmentId);
  }

  private async visit(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
  ) {
    await this.access.readable(m, locationId);
    const visit = await this.prisma.appointment.findFirst({
      where: { id: appointmentId, locationId },
      include: {
        staff: { select: { userId: true } },
        customer: { select: { email: true, anonymizedAt: true } },
      },
    });
    if (!visit) throw notFound('Appointment');
    // Reception («manage all appointments») acts for everyone, like it marks «Nie przyszedł».
    if (m.role === 'staff' && visit.staff.userId !== userId) {
      if (!m.permissions.manageAllAppointments) throw forbidden();
    }
    return visit;
  }
}

// PostgreSQL UUIDs are case-insensitive, but the outbox key is text.
const key = (appointmentId: string) => `${CLIENT_NO_SHOW_REBOOK}:${appointmentId.toLowerCase()}`;
