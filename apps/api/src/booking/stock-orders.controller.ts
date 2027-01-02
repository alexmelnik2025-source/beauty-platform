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
  saveStockOrderSchema,
  sentStockOrderSchema,
  stockOrdersSchema,
  type SaveStockOrderInput,
  type StockOrdersResponse,
} from './stock-orders.schemas';
import { StockOrdersService } from './stock-orders.service';

const uuid = (what: string) => new ParseUUIDPipe({ exceptionFactory: () => notFound(what) });

/** N75 "Zamówienie": drafts for suppliers. Nothing is bought or sent by the platform. */
@ApiTags('products')
@ApiBearerAuth()
@Controller('organizations/:orgId/locations/:locationId/stock-orders')
@UseGuards(MembershipGuard)
@RequireSection('manageShop')
export class StockOrdersController {
  constructor(private readonly orders: StockOrdersService) {}

  @Get()
  @ApiOperation({ summary: '"Zamówienie": the drafts and what is on the way' })
  @ApiZodResponse(stockOrdersSchema)
  list(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
  ): Promise<StockOrdersResponse> {
    return this.orders.list(m, locationId);
  }

  @Put('draft')
  @ApiOperation({
    summary: '"Zapisz": keep the draft for a supplier',
    description:
      'N75. One draft for each supplier. Saving the same again changes nothing. Somebody saved another one meanwhile → 409 STOCK_ORDER_CHANGED.',
  })
  @ApiZodBody(saveStockOrderSchema)
  @ApiZodResponse(stockOrdersSchema)
  save(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Body(new ZodValidationPipe(saveStockOrderSchema)) body: SaveStockOrderInput,
  ): Promise<StockOrdersResponse> {
    return this.orders.save(m, auth.userId, locationId, body);
  }

  @Post(':orderId/sent')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '"Wysłane": a person says the order was sent to the supplier',
    description:
      'N75. Only a mark: the platform sends nothing. The pieces are on the way from now on. Repeating is fine. Nothing ordered → 409 STOCK_ORDER_EMPTY; another version → 409 STOCK_ORDER_CHANGED.',
  })
  @ApiZodBody(sentStockOrderSchema)
  @ApiZodResponse(stockOrdersSchema)
  sent(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Param('orderId', uuid('Stock order')) orderId: string,
    @Body(new ZodValidationPipe(sentStockOrderSchema)) body: { version: number },
  ): Promise<StockOrdersResponse> {
    return this.orders.sent(m, auth.userId, locationId, orderId, body.version);
  }

  @Post(':orderId/close')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'A draft nobody needs, or the rest of an order that will not come',
    description: 'Repeating is fine.',
  })
  @ApiZodResponse(stockOrdersSchema)
  close(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Param('orderId', uuid('Stock order')) orderId: string,
  ): Promise<StockOrdersResponse> {
    return this.orders.close(m, locationId, orderId);
  }
}
