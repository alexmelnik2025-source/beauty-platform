import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { CurrentAuth } from '../auth/decorators';
import { notFound } from '../common/app-exception';
import { Idempotent } from '../common/idempotency.interceptor';
import { ApiZodBody, ApiZodResponse } from '../common/openapi';
import type { AuthContext, MembershipContext } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import {
  CurrentMembership,
  MembershipGuard,
  RequireRoles,
} from '../organizations/membership.guard';
import {
  finishLeavingSchema,
  leavingSummarySchema,
  StaffLeavingService,
  transferVisitSchema,
  type FinishLeavingInput,
  type TransferVisitInput,
} from './staff-leaving.service';

const uuid = (what: string) => new ParseUUIDPipe({ exceptionFactory: () => notFound(what) });

@ApiTags('staff')
@ApiBearerAuth()
@ApiParam({ name: 'orgId', type: String, format: 'uuid' })
@Controller('organizations/:orgId/locations/:locationId/staff/:staffId/leaving')
@UseGuards(MembershipGuard)
@RequireRoles('owner', 'manager')
export class StaffLeavingController {
  constructor(private readonly leaving: StaffLeavingService) {}

  @Get()
  @ApiOperation({
    summary:
      'Upcoming visits and portfolio before departure. Only the owner sees pending invitations sent by this specialist.',
  })
  @ApiZodResponse(leavingSummarySchema)
  summary(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Param('staffId', uuid('Staff member')) staffId: string,
  ) {
    return this.leaving.summary(m, locationId, staffId);
  }

  @Post('appointments/:appointmentId/transfer')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Idempotent()
  @ApiOperation({
    summary:
      'Transfer one future visit to another specialist at this location, keeping its time unless a new start is supplied.',
  })
  @ApiZodBody(transferVisitSchema)
  transfer(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Param('staffId', uuid('Staff member')) staffId: string,
    @Param('appointmentId', uuid('Appointment')) appointmentId: string,
    @Body(new ZodValidationPipe(transferVisitSchema)) body: TransferVisitInput,
  ) {
    return this.leaving.transfer(m, auth.userId, locationId, staffId, appointmentId, body);
  }

  @Post()
  @HttpCode(HttpStatus.NO_CONTENT)
  @Idempotent()
  @ApiOperation({
    summary: 'End access and bookings at this location. Keep works unless explicitly deleted.',
    description:
      'Send the staff version from the summary. 409 STAFF_HAS_UPCOMING_VISITS includes futureVisitCount. Access to other locations is preserved.',
  })
  @ApiZodBody(finishLeavingSchema)
  finish(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Param('staffId', uuid('Staff member')) staffId: string,
    @Body(new ZodValidationPipe(finishLeavingSchema)) body: FinishLeavingInput,
  ) {
    return this.leaving.finish(m, auth.userId, locationId, staffId, body);
  }
}
