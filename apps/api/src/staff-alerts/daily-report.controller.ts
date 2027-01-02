import { Body, Controller, Get, Param, ParseUUIDPipe, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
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
  dailyQuery,
  dailyReportSchema,
  dailySettingsInput,
  dailySettingsSchema,
  settingsQuery,
  type DailySettingsInput,
} from './daily-report.schemas';
import { DailyReports } from './daily-report.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => notFound('Location') });
const target = {
  name: 'membershipId',
  required: false,
  description: 'Owner only for another member of this location. Defaults to yourself.',
};

@ApiTags('reports')
@ApiBearerAuth()
@Controller('organizations/:orgId/locations/:locationId/daily-report')
@UseGuards(MembershipGuard)
@RequireSection('viewReports')
export class DailyReportController {
  constructor(private readonly reports: DailyReports) {}

  @Get('settings')
  @ApiQuery(target)
  @ApiOperation({ summary: 'Personal evening report settings, off by default' })
  @ApiZodResponse(dailySettingsSchema)
  settings(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid) locationId: string,
    @Query(new ZodValidationPipe(settingsQuery)) query: { membershipId?: string },
  ) {
    return this.reports.settings(m, locationId, query.membershipId);
  }

  @Put('settings')
  @ApiQuery(target)
  @ApiOperation({
    summary: 'Choose report time, sections and delivery',
    description:
      'Only the owner can grant access. Enabling replaces your 22:00 reminder. Unspecified fields are unchanged. Version 0 for the first save, 409 on conflict.',
  })
  @ApiZodBody(dailySettingsInput)
  @ApiZodResponse(dailySettingsSchema)
  update(
    @CurrentMembership() m: MembershipContext,
    @CurrentAuth() auth: AuthContext,
    @Param('locationId', uuid) locationId: string,
    @Query(new ZodValidationPipe(settingsQuery)) query: { membershipId?: string },
    @Body(new ZodValidationPipe(dailySettingsInput)) input: DailySettingsInput,
  ) {
    return this.reports.update(m, auth.userId, locationId, query.membershipId, input);
  }

  @Get()
  @ApiOperation({
    summary: 'Current figures for a summary.daily notification, limited to the selected sections',
  })
  @ApiQuery({ name: 'date', description: 'Salon-local date YYYY-MM-DD' })
  @ApiZodResponse(dailyReportSchema)
  get(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid) locationId: string,
    @Query(new ZodValidationPipe(dailyQuery)) query: { date: string },
  ) {
    return this.reports.get(m, locationId, query.date);
  }
}
