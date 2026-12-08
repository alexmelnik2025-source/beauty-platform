import { Body, Controller, Get, Param, ParseUUIDPipe, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentAuth } from '../auth/decorators';
import { notFound } from '../common/app-exception';
import { ApiZodBody, ApiZodResponse } from '../common/openapi';
import type { AuthContext, MembershipContext } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import {
  CurrentMembership,
  MembershipGuard,
  RequireSection,
} from '../organizations/membership.guard';
import {
  staffAlertSettingsSchema,
  updateStaffAlertSettingsSchema,
  type StaffAlertSettingsResponse,
  type UpdateStaffAlertSettingsInput,
} from './staff-alerts.schemas';
import { StaffAlertsService } from './staff-alerts.service';

const uuid = (what: string) => new ParseUUIDPipe({ exceptionFactory: () => notFound(what) });

/** Automation (owner 08.12.2026): «Ustawienia powiadomień» — the salon's own alerts. */
@ApiTags('locations')
@ApiBearerAuth()
@Controller('organizations/:orgId/locations/:locationId')
@UseGuards(MembershipGuard)
export class StaffAlertsController {
  constructor(private readonly alerts: StaffAlertsService) {}

  @Get('staff-alert-settings')
  @RequireSection('manageSettings')
  @ApiOperation({
    summary: 'Which alerts the app sends the people of the salon by itself (all on by default)',
  })
  @ApiZodResponse(staffAlertSettingsSchema)
  get(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
  ): Promise<StaffAlertSettingsResponse> {
    return this.alerts.get(m, locationId);
  }

  @Put('staff-alert-settings')
  @RequireSection('manageSettings')
  @ApiOperation({
    summary: 'Switch the salon alerts on or off',
    description:
      'version: 0 before the first save; 409 VERSION_CONFLICT when someone saved first. Fields left out keep their value.',
  })
  @ApiZodBody(updateStaffAlertSettingsSchema)
  @ApiZodResponse(staffAlertSettingsSchema)
  update(
    @CurrentMembership() m: MembershipContext,
    @CurrentAuth() auth: AuthContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Body(new ZodValidationPipe(updateStaffAlertSettingsSchema))
    body: UpdateStaffAlertSettingsInput,
  ): Promise<StaffAlertSettingsResponse> {
    return this.alerts.update(m, auth.userId, locationId, body);
  }
}
