import { Body, Controller, Get, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentAuth } from '../auth/decorators';
import { ApiZodBody, ApiZodResponse } from '../common/openapi';
import type { AuthContext, MembershipContext } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import {
  CurrentMembership,
  MembershipGuard,
  RequireSection,
} from '../organizations/membership.guard';
import {
  ReferralService,
  referralSettingsSchema,
  updateReferralSchema,
  type ReferralSettingsResponse,
  type UpdateReferralInput,
} from './referral';

/** "Refer a friend": the salon's switch and two numbers. Rights as for promo codes. */
@ApiTags('loyalty')
@ApiBearerAuth()
@Controller('organizations/:orgId/loyalty/referral')
@UseGuards(MembershipGuard)
@RequireSection('manageSettings')
export class ReferralController {
  constructor(private readonly referral: ReferralService) {}

  @Get()
  @ApiOperation({
    summary: '"Refer a friend": the switch, the two numbers and the two counters',
    description: 'Defaults with version 0 if never saved.',
  })
  @ApiZodResponse(referralSettingsSchema)
  get(@CurrentMembership() m: MembershipContext): Promise<ReferralSettingsResponse> {
    return this.referral.get(m);
  }

  @Put()
  @ApiOperation({
    summary: 'Save "Refer a friend". Send the version you read',
    description:
      '409 REFERRAL_NEEDS_LOYALTY: it cannot be switched on while salon bonuses are off.',
  })
  @ApiZodBody(updateReferralSchema)
  @ApiZodResponse(referralSettingsSchema)
  update(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Body(new ZodValidationPipe(updateReferralSchema)) body: UpdateReferralInput,
  ): Promise<ReferralSettingsResponse> {
    return this.referral.update(m, auth.userId, body);
  }
}
