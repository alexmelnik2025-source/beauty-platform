import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../common/app-exception';
import { AuditService } from '../common/audit.service';
import type { MembershipContext } from '../common/request-context';
import type { StaffAlertSettings } from '../generated/prisma/client';
import { LocationAccessService } from '../organizations/location-access.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  DEFAULT_STAFF_ALERT_SETTINGS,
  type StaffAlertSettingsResponse,
  type StaffAlertSwitches,
  type UpdateStaffAlertSettingsInput,
} from './staff-alerts.schemas';

const conflict = (): AppException =>
  new AppException(
    HttpStatus.CONFLICT,
    'VERSION_CONFLICT',
    'The settings were changed by someone else. Reload and try again',
  );

export function alertSwitches(row: StaffAlertSettings | null | undefined): StaffAlertSwitches {
  return {
    morningSummary: row?.morningSummary ?? DEFAULT_STAFF_ALERT_SETTINGS.morningSummary,
    unclosedVisits: row?.unclosedVisits ?? DEFAULT_STAFF_ALERT_SETTINGS.unclosedVisits,
    syncFailure: row?.syncFailure ?? DEFAULT_STAFF_ALERT_SETTINGS.syncFailure,
    lowStock: row?.lowStock ?? DEFAULT_STAFF_ALERT_SETTINGS.lowStock,
    shopOrders: row?.shopOrders ?? DEFAULT_STAFF_ALERT_SETTINGS.shopOrders,
    newReviews: row?.newReviews ?? DEFAULT_STAFF_ALERT_SETTINGS.newReviews,
    awaitingApproval: row?.awaitingApproval ?? DEFAULT_STAFF_ALERT_SETTINGS.awaitingApproval,
    awaitingApprovalHours:
      row?.awaitingApprovalHours ?? DEFAULT_STAFF_ALERT_SETTINGS.awaitingApprovalHours,
    tillDifferenceGrosze:
      row?.tillDifferenceGrosze ?? DEFAULT_STAFF_ALERT_SETTINGS.tillDifferenceGrosze,
    monthlySummary: row?.monthlySummary ?? DEFAULT_STAFF_ALERT_SETTINGS.monthlySummary,
    masterStatement: row?.masterStatement ?? DEFAULT_STAFF_ALERT_SETTINGS.masterStatement,
    noShowRebookOffer: row?.noShowRebookOffer ?? DEFAULT_STAFF_ALERT_SETTINGS.noShowRebookOffer,
  };
}

function toResponse(row: StaffAlertSettings | null): StaffAlertSettingsResponse {
  return { ...alertSwitches(row), version: row?.version ?? 0 };
}

/**
 * Automation (owner 08.12.2026): «Ustawienia powiadomień» of a location — which alerts the app
 * sends the people of the salon by itself. Owners and the location's managers change them.
 */
@Injectable()
export class StaffAlertsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
    private readonly audit: AuditService,
  ) {}

  async get(m: MembershipContext, locationId: string): Promise<StaffAlertSettingsResponse> {
    await this.access.readable(m, locationId);
    return toResponse(await this.prisma.staffAlertSettings.findUnique({ where: { locationId } }));
  }

  async update(
    m: MembershipContext,
    actorUserId: string,
    locationId: string,
    input: UpdateStaffAlertSettingsInput,
  ): Promise<StaffAlertSettingsResponse> {
    await this.access.writable(m, locationId, 'manageSettings');
    const { version, ...data } = input;
    const saved = await this.prisma.$transaction(async (tx) => {
      const current = await tx.staffAlertSettings.findUnique({ where: { locationId } });
      if ((current?.version ?? 0) !== version) throw conflict();
      let row: StaffAlertSettings;
      if (current) {
        const result = await tx.staffAlertSettings.updateMany({
          where: { locationId, version },
          data: { ...data, version: { increment: 1 } },
        });
        if (result.count !== 1) throw conflict();
        row = await tx.staffAlertSettings.findUniqueOrThrow({ where: { locationId } });
      } else {
        row = await tx.staffAlertSettings.create({ data: { locationId, ...data } }).catch(() => {
          throw conflict();
        });
      }
      const before = alertSwitches(current);
      const fields = (Object.keys(data) as (keyof typeof data)[]).filter(
        (k) => before[k] !== data[k],
      );
      await this.audit.record(
        {
          organizationId: m.organizationId,
          actorUserId,
          action: 'location.staff_alert_settings_set',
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
}
