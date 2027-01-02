import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentAuth } from '../../auth/decorators';
import { notFound } from '../../common/app-exception';
import { ApiZodBody, ApiZodResponse } from '../../common/openapi';
import type { AuthContext, MembershipContext } from '../../common/request-context';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import {
  CurrentMembership,
  MembershipGuard,
  RequireRoles,
} from '../../organizations/membership.guard';
import {
  baseStockSchema,
  resolveGapSchema,
  stockMasterSchema,
  type BaseStockResponse,
  type ResolveGapInput,
  type StockMasterInput,
} from './base-counts.schemas';
import { BaseCountsService } from './base-counts.service';

const uuid = (what: string) => new ParseUUIDPipe({ exceptionFactory: () => notFound(what) });

/** N67: the "Base" screen. Owners and managers only, like the rest of the connection. */
@ApiTags('shop')
@ApiBearerAuth()
@Controller('organizations/:orgId/locations/:locationId/shop/integrations/base/stock')
@UseGuards(MembershipGuard)
@RequireRoles('owner', 'manager')
export class BaseCountsController {
  constructor(private readonly counts: BaseCountsService) {}

  @Get()
  @ApiOperation({
    summary: 'N67: who counts the goods, what waits for Base and which counts differ',
    description: 'Reads only the salon’s own records, never Base. 409 BASE_NOT_CONNECTED.',
  })
  @ApiZodResponse(baseStockSchema)
  read(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
  ): Promise<BaseStockResponse> {
    return this.counts.read(m, locationId);
  }

  @Put('master')
  @ApiOperation({
    summary: '"Kto liczy towar": Base or VIBNI',
    description:
      'base: a renewal takes over the count of Base with the movements it does not know yet. vibni: the count of the salon stays and a different one in Base waits for a person. Changes no count. 409 BASE_STOCK_DIFFERENCES when going back to base with counts still to choose.',
  })
  @ApiZodBody(stockMasterSchema)
  @ApiZodResponse(baseStockSchema)
  master(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Body(new ZodValidationPipe(stockMasterSchema)) body: StockMasterInput,
  ): Promise<BaseStockResponse> {
    return this.counts.setMaster(m, locationId, body.master);
  }

  @Post(':productId/resolve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '"Wybierz": whose count of this product is right',
    description:
      'base: the salon takes the count of Base (a "correction" in the history). vibni: the salon keeps its own and the difference joins the queue for Base. 409 STOCK_CHANGED when the counts are not the ones sent. Nothing happens when the counts agree, so a repeat is safe.',
  })
  @ApiZodBody(resolveGapSchema)
  @ApiZodResponse(baseStockSchema)
  resolve(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Param('productId', uuid('Product')) productId: string,
    @Body(new ZodValidationPipe(resolveGapSchema)) body: ResolveGapInput,
  ): Promise<BaseStockResponse> {
    return this.counts.resolve(m, auth.userId, locationId, productId, body);
  }
}
