import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { CurrentAuth } from '../auth/decorators';
import { Idempotent } from '../common/idempotency.interceptor';
import { ApiZodBody, ApiZodResponse } from '../common/openapi';
import type { AuthContext, MembershipContext } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import {
  CurrentMembership,
  MembershipGuard,
  RequireRoles,
} from '../organizations/membership.guard';
import { PrismaService } from '../prisma/prisma.service';
import { readCompliance, submitCompliance } from './cosmetics';
import { cosmeticResponse, submitCosmetic, type Submission } from './cosmetics.schemas';

@ApiTags('shop')
@ApiBearerAuth()
@ApiParam({ name: 'orgId', type: String, format: 'uuid' })
@Controller('organizations/:orgId/sellers/:sellerId/offers/:productId/compliance')
@UseGuards(MembershipGuard)
@RequireRoles('owner')
export class CosmeticsController {
  constructor(private readonly db: PrismaService) {}

  @Get(':complianceId')
  @ApiOperation({ summary: 'Read a private cosmetic dossier and its current status' })
  @ApiZodResponse(cosmeticResponse)
  get(
    @CurrentMembership() m: MembershipContext,
    @Param('sellerId', ParseUUIDPipe) sellerId: string,
    @Param('productId', ParseUUIDPipe) productId: string,
    @Param('complianceId', ParseUUIDPipe) id: string,
  ) {
    return readCompliance(this.db, {
      id,
      sellerId,
      productId,
      offer: { sellerId, sellerLocation: { organizationId: m.organizationId } },
    });
  }

  @Post()
  @Idempotent()
  @ApiOperation({
    summary: 'Submit physical label evidence for an offer and LOT for independent review',
  })
  @ApiZodBody(submitCosmetic)
  @ApiZodResponse(cosmeticResponse, HttpStatus.CREATED)
  submit(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('sellerId', ParseUUIDPipe) sellerId: string,
    @Param('productId', ParseUUIDPipe) productId: string,
    @Body(new ZodValidationPipe(submitCosmetic)) input: Submission,
  ) {
    return this.db.$transaction((tx) =>
      submitCompliance(tx, m.organizationId, sellerId, productId, auth.userId, input),
    );
  }
}
