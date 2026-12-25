import { Body, Controller, Get, Headers, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Public } from '../auth/decorators';
import { IDEMPOTENCY_KEY } from '../common/idempotency.interceptor';
import { ApiZodBody, ApiZodResponse } from '../common/openapi';
import { RateLimiterService } from '../common/rate-limiter.service';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import {
  basketOrderInput,
  clientOrders,
  marketBasketConflict,
  placedMarketOrder,
  type BasketOrderInput,
  type ClientOrdersResponse,
  type PlacedMarketOrderResponse,
} from '../shop/market-basket.schemas';
import { MarketOrdersService } from '../shop/market-orders';
import { ClientGuard, CurrentClient } from './client-auth';
import type { ClientAuth } from './client.service';

const keyPipe = new ZodValidationPipe(
  z.string().regex(IDEMPOTENCY_KEY, 'Idempotency-Key must be 8–100 letters, digits, - or _'),
);

/** Task A21: my orders, each with its parts at one or several salons. */
@ApiTags('client app')
@Public()
@UseGuards(ClientGuard)
@ApiBearerAuth()
@Controller('client/market/orders')
export class ClientOrdersController {
  constructor(
    private readonly orders: MarketOrdersService,
    private readonly limiter: RateLimiterService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'My orders, the latest first, with a part per seller and salon',
    description:
      'The same salon orders as GET /v1/client/shop/orders, gathered into what was ordered at once. An order of one salon has one part.',
  })
  @ApiZodResponse(clientOrders)
  list(@CurrentClient() client: ClientAuth): Promise<ClientOrdersResponse> {
    return this.orders.mine(client);
  }

  // Not @Idempotent(): the key is kept with the order, so it works for good and after a crash.
  @Post()
  @ApiOperation({
    summary: 'Order the confirmed Market basket: every part collected and paid at its salon',
    description:
      'All parts or none. Ordered lines leave the basket. Repeating a request with its Idempotency-Key returns the same order; with another version → 422 IDEMPOTENCY_KEY_REUSED. 409 with the fresh `basket`: BASKET_CHANGED (price, stock, permission, country or pickup time changed, or the confirmation expired), BASKET_NOT_CONFIRMED.',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'Made by the device once per order (8–100 letters, digits, - or _)',
  })
  @ApiZodBody(basketOrderInput)
  @ApiZodResponse(placedMarketOrder, HttpStatus.CREATED)
  @ApiZodResponse(marketBasketConflict, HttpStatus.CONFLICT)
  place(
    @CurrentClient() client: ClientAuth,
    @Headers('idempotency-key') key: string | undefined,
    @Body(new ZodValidationPipe(basketOrderInput)) body: BasketOrderInput,
  ): Promise<PlacedMarketOrderResponse> {
    this.limiter.hit(`market-order:${client.personId}`, 20, 600_000);
    return this.orders.place(client, keyPipe.transform(key) as string, body);
  }
}
