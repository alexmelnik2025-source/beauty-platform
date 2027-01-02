import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentAuth } from '../auth/decorators';
import { notFound } from '../common/app-exception';
import { Idempotent } from '../common/idempotency.interceptor';
import { ApiZodBody, ApiZodResponse } from '../common/openapi';
import type { AuthContext, MembershipContext } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import {
  CurrentMembership,
  MembershipGuard,
  RequireSection,
} from '../organizations/membership.guard';
import {
  internalUseQuerySchema,
  internalUseResultSchema,
  internalUseSchema,
  internalUsesSchema,
  type InternalUseInput,
  type InternalUseResult,
  type InternalUsesResponse,
} from './internal-use.schemas';
import { InternalUseService } from './internal-use.service';

const uuid = (what: string) => new ParseUUIDPipe({ exceptionFactory: () => notFound(what) });

/** N70 "Do pracy": only whoever manages the shop — the answers carry purchase prices. */
@ApiTags('products')
@ApiBearerAuth()
@Controller('organizations/:orgId/locations/:locationId/products')
@UseGuards(MembershipGuard)
@RequireSection('manageShop')
export class InternalUseController {
  constructor(private readonly uses: InternalUseService) {}

  @Get('internal-use')
  @ApiOperation({ summary: '"Do pracy": what was taken for work in a month and what it cost' })
  @ApiQuery({ name: 'month', required: false, type: String })
  @ApiZodResponse(internalUsesSchema)
  list(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Query(new ZodValidationPipe(internalUseQuerySchema)) query: { month?: string },
  ): Promise<InternalUsesResponse> {
    return this.uses.list(m, locationId, query.month);
  }

  @Post(':productId/internal-use')
  @Idempotent()
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '"Do pracy": take pieces from the shelf for work',
    description:
      'N70. They leave the stock at once, so no shop sells them, and their purchase price of that day becomes the cost of materials. More than in stock → 409 OUT_OF_STOCK; put aside for clients → 409 PRODUCT_RESERVED; not counted → 409 NOT_COUNTED; an expired batch in stock → 409 LOT_EXPIRED.',
  })
  @ApiZodBody(internalUseSchema)
  @ApiZodResponse(internalUseResultSchema)
  take(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Param('productId', uuid('Product')) productId: string,
    @Body(new ZodValidationPipe(internalUseSchema)) body: InternalUseInput,
  ): Promise<InternalUseResult> {
    return this.uses.take(m, auth.userId, locationId, productId, body);
  }

  @Post('internal-use/:useId/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '"Do pracy": undo it — the pieces are back on the shelf',
    description:
      'Repeating is fine: they come back once. A product removed from the list since → 404.',
  })
  @ApiZodResponse(internalUseResultSchema)
  cancel(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Param('useId', uuid('Internal use')) useId: string,
  ): Promise<InternalUseResult> {
    return this.uses.cancel(m, auth.userId, locationId, useId);
  }
}
