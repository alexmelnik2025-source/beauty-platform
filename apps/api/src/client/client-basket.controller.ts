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
import { Public } from '../auth/decorators';
import { notFound } from '../common/app-exception';
import { ApiZodBody, ApiZodResponse } from '../common/openapi';
import { RateLimiterService } from '../common/rate-limiter.service';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { PrismaService } from '../prisma/prisma.service';
import {
  confirmBasket,
  mergeBasket,
  readBasket,
  setBasketItem,
  setBasketPickup,
} from '../shop/market-basket';
import {
  basketConfirmInput,
  basketItemInput,
  basketMergeInput,
  basketPickupInput,
  marketBasket,
  marketBasketConflict,
  mergedMarketBasket,
  type BasketConfirmInput,
  type BasketItemInput,
  type BasketMergeInput,
  type BasketPickupInput,
  type MarketBasketResponse,
  type MergedMarketBasketResponse,
} from '../shop/market-basket.schemas';
import { ClientGuard, CurrentClient } from './client-auth';
import type { ClientAuth } from './client.service';

const offerPipe = new ParseUUIDPipe({ exceptionFactory: () => notFound('Product') });

/**
 * Task A19L: my Market basket with offers of several salons, each part collected and paid at its
 * own salon. The basket is always the caller's own: no route takes a client or basket id.
 */
@ApiTags('client app')
@Public()
@UseGuards(ClientGuard)
@ApiBearerAuth()
@Controller('client/market/basket')
export class ClientBasketController {
  constructor(
    private readonly db: PrismaService,
    private readonly limiter: RateLimiterService,
  ) {}

  private person({ personId }: ClientAuth) {
    this.limiter.hit(`client-basket:${personId}`, 120, 60_000);
    return personId;
  }

  @Get()
  @ApiOperation({
    summary: 'My Market basket, calculated now: a part per salon and the total',
    description:
      'Nothing is reserved. `calculation` gets a new version when a price, stock, permission, address or pickup time changes, or after 15 minutes; the client then has to confirm again.',
  })
  @ApiZodResponse(marketBasket)
  read(@CurrentClient() client: ClientAuth): Promise<MarketBasketResponse> {
    return readBasket(this.db, this.person(client));
  }

  @Put('items/:marketOfferId')
  @ApiOperation({
    summary: 'Set how many pieces of an offer I want; 0 removes it',
    description:
      '404: not offered in the Polish Market now. 409 with the fresh `basket`: BASKET_CHANGED (another device changed it), OUT_OF_STOCK, BASKET_FULL (over 50 offers). Repeating a request is fine.',
  })
  @ApiZodBody(basketItemInput)
  @ApiZodResponse(marketBasket)
  @ApiZodResponse(marketBasketConflict, HttpStatus.CONFLICT)
  item(
    @CurrentClient() client: ClientAuth,
    @Param('marketOfferId', offerPipe) id: string,
    @Body(new ZodValidationPipe(basketItemInput)) body: BasketItemInput,
  ): Promise<MarketBasketResponse> {
    return setBasketItem(this.db, this.person(client), id.toLowerCase(), body);
  }

  @Put('pickups/:slug')
  @ApiOperation({
    summary: 'Choose when I collect the part of one salon',
    description:
      'Times: GET /v1/public/locations/{slug}/shop/pickups. 404: nothing of this salon in the basket. 409 INVALID_PICKUP_TIME, or BASKET_CHANGED with the fresh `basket`.',
  })
  @ApiZodBody(basketPickupInput)
  @ApiZodResponse(marketBasket)
  @ApiZodResponse(marketBasketConflict, HttpStatus.CONFLICT)
  pickup(
    @CurrentClient() client: ClientAuth,
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(basketPickupInput)) body: BasketPickupInput,
  ): Promise<MarketBasketResponse> {
    return setBasketPickup(this.db, this.person(client), slug, body);
  }

  @Post('confirm')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'I agree to this calculation; valid for 15 minutes unless something changes',
    description:
      'Places no order. 409 with the fresh `basket`: BASKET_CHANGED (this version is outdated or expired), PICKUP_TIME_REQUIRED, BASKET_EMPTY, ORDER_TOO_LARGE.',
  })
  @ApiZodBody(basketConfirmInput)
  @ApiZodResponse(marketBasket)
  @ApiZodResponse(marketBasketConflict, HttpStatus.CONFLICT)
  confirm(
    @CurrentClient() client: ClientAuth,
    @Body(new ZodValidationPipe(basketConfirmInput)) body: BasketConfirmInput,
  ): Promise<MarketBasketResponse> {
    return confirmBasket(this.db, this.person(client), body);
  }

  @Post('merge')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Take over the basket I filled as a guest, after signing in',
    description:
      'Each offer once, with the larger quantity. `skipped` lists what could not be taken over. The same `mergeId` again changes nothing; with other items → 422 IDEMPOTENCY_KEY_REUSED.',
  })
  @ApiZodBody(basketMergeInput)
  @ApiZodResponse(mergedMarketBasket)
  merge(
    @CurrentClient() client: ClientAuth,
    @Body(new ZodValidationPipe(basketMergeInput)) body: BasketMergeInput,
  ): Promise<MergedMarketBasketResponse> {
    return mergeBasket(this.db, this.person(client), body);
  }
}
