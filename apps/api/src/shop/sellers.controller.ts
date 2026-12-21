import {
  Body,
  Controller,
  Get,
  Headers,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { CurrentAuth } from '../auth/decorators';
import { AppException, notFound } from '../common/app-exception';
import { Idempotent } from '../common/idempotency.interceptor';
import { ApiZodBody, ApiZodResponse } from '../common/openapi';
import type { AuthContext, MembershipContext } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import {
  CurrentMembership,
  MembershipGuard,
  RequireRoles,
  RequireSection,
} from '../organizations/membership.guard';
import {
  createSellerSchema,
  sellerSchema,
  sellersSchema,
  type CreateSellerInput,
} from './sellers.schemas';
import { SellersService } from './sellers.service';

@ApiTags('shop')
@ApiBearerAuth()
@ApiParam({ name: 'orgId', type: String, format: 'uuid' })
@Controller('organizations/:orgId/sellers')
@UseGuards(MembershipGuard)
export class SellersController {
  constructor(private readonly sellers: SellersService) {}

  @Get()
  @RequireSection('manageShop')
  @ApiOperation({ summary: 'List shops this member can manage' })
  @ApiZodResponse(sellersSchema)
  list(@CurrentMembership() m: MembershipContext) {
    return this.sellers.list(m);
  }

  @Get(':sellerId')
  @RequireSection('manageShop')
  @ApiOperation({ summary: 'Get one shop this member can manage' })
  @ApiZodResponse(sellerSchema)
  get(
    @CurrentMembership() m: MembershipContext,
    @Param('sellerId', new ParseUUIDPipe({ exceptionFactory: () => notFound('Seller') }))
    id: string,
  ) {
    return this.sellers.get(m, id);
  }

  @Post()
  @RequireRoles('owner')
  @Idempotent()
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({ summary: 'Create a seller draft with optional salon locations' })
  @ApiZodBody(createSellerSchema)
  @ApiZodResponse(sellerSchema, HttpStatus.CREATED)
  create(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Headers('idempotency-key') key: string | undefined,
    @Body(new ZodValidationPipe(createSellerSchema)) input: CreateSellerInput,
  ) {
    if (!key) throw new AppException(400, 'VALIDATION_ERROR', 'Idempotency-Key is required');
    return this.sellers.createDraft(m, auth.userId, input);
  }
}
