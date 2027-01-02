import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import { readClientToken } from '../client/client-auth';
import { marketChoice } from '../client/client-market';
import { notFound } from '../common/app-exception';
import { ApiZodBody, ApiZodResponse } from '../common/openapi';
import { RateLimiterService } from '../common/rate-limiter.service';
import type { AppRequest } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { PrismaService } from '../prisma/prisma.service';
import { marketHome } from './market-home';
import {
  homeQuery,
  marketHomeSchema,
  type HomeQuery,
  type MarketHome,
} from './market-home.schemas';
import { ReservationsService } from './reservations.service';
import {
  reserveProductSchema,
  usedProductsSchema,
  visitProductsSchema,
  type UsedProductsResponse,
  type ReserveProductInput,
  type VisitProductsResponse,
  publicSalonProductsSchema,
  publicShopListSchema,
  publicShopProductSchema,
  publicShopQuerySchema,
  SHOP_CATEGORIES,
  MARKET_SORTS,
  type PublicSalonProductsResponse,
  type PublicShopListResponse,
  type PublicShopProductResponse,
  type PublicShopQuery,
} from './shop.schemas';
import { ShopService } from './shop.service';

const countryQuery = marketChoice.pick({ country: true }).partial().strip();
const ApiBuyerCountry = ApiQuery({
  name: 'country',
  required: false,
  type: String,
  pattern: '^[A-Z]{2}$',
  example: 'PL',
  description:
    'Buyer country. Required when multiple markets are available and no country is saved. Must match the saved country if present.',
});
type CountryQuery = { country?: string };

const uuid = (what: string) => new ParseUUIDPipe({ exceptionFactory: () => notFound(what) });

/**
 * Task Q3: what clients see — "Produkty salonu" on a salon's booking page and the "Sklep" tab of
 * the client app. Only public data: names, prices, whether a product is available, the salon's
 * name and address. Stock numbers, purchase prices and suppliers never leave the salon.
 */
@ApiTags('public')
@Public()
@Controller('public')
export class PublicShopController {
  constructor(
    private readonly db: PrismaService,
    private readonly shop: ShopService,
    private readonly reservations: ReservationsService,
    private readonly limiter: RateLimiterService,
  ) {}

  @Get('locations/:slug/products')
  @ApiOperation({
    summary: '"Produkty salonu": what the salon sells to its clients, to pick up at a visit',
    description:
      'Task Q3. Only salons open for online booking (otherwise 404), only products the salon shows to clients (`inSalonShop`) and still sells. `available` is false when the salon counts its pieces and has none left.',
  })
  @ApiBuyerCountry
  @ApiZodResponse(publicSalonProductsSchema)
  salonProducts(
    @Req() req: AppRequest,
    @Param('slug') slug: string,
    @Query(new ZodValidationPipe(countryQuery)) { country }: CountryQuery,
  ): Promise<PublicSalonProductsResponse> {
    this.limiter.hit(`public:ip:${req.ip}`, 300, 60_000);
    return this.shop.salonProducts(slug, { country, token: readClientToken(req) });
  }

  @Get('shop/home')
  @ApiOperation({
    summary: 'Market home for a guest or a signed-in client',
    description:
      'Optional client cookie or bearer token. Only a live client session includes the nearest confirmed visit with pickup offers, latest available specialist selection and previously bought items. Empty sections are omitted. Poland only.',
  })
  @ApiBuyerCountry
  @ApiQuery({
    name: 'city',
    required: false,
    type: String,
    description:
      'Limit nearby pickup to this city. Defaults to the saved city without coordinates.',
  })
  @ApiQuery({
    name: 'near',
    required: false,
    type: String,
    example: '52.23,21.01',
    description:
      'Latitude,longitude for nearest pickup first. Without coordinates or a city, nearby is omitted.',
  })
  @ApiZodResponse(marketHomeSchema)
  home(
    @Req() req: AppRequest,
    @Query(new ZodValidationPipe(homeQuery)) query: HomeQuery,
  ): Promise<MarketHome> {
    this.limiter.hit(`public:shop:ip:${req.ip}`, 120, 60_000);
    const token = readClientToken(req);
    return this.db.$transaction((tx) => marketHome(tx, query, token), {
      isolationLevel: 'RepeatableRead',
    });
  }

  @Get('shop/products')
  @ApiOperation({
    summary: 'Search the public Market catalogue',
    description:
      'Use cursor=start for the first compact page. Search, sort and offer filters also select compact cards: one best offer (available first, then cheapest), distinct sellerCount and full-result facets. Unfiltered legacy numbered lists retain all offers. The product detail always includes all public offers.',
  })
  @ApiQuery({
    name: 'q',
    required: false,
    type: String,
    description: 'Brand, name and variant words in any order, or exact EAN',
  })
  @ApiQuery({ name: 'sort', required: false, enum: MARKET_SORTS })
  @ApiQuery({ name: 'brand', required: false, type: String })
  @ApiQuery({ name: 'salon', required: false, type: String, description: 'Salon slug' })
  @ApiQuery({
    name: 'available',
    required: false,
    type: Boolean,
    description: 'Only orderable offers after reservations and shop pauses when true',
  })
  @ApiQuery({
    name: 'minPriceGrosze',
    required: false,
    type: Number,
    minimum: 0,
    maximum: 2147483647,
  })
  @ApiQuery({
    name: 'maxPriceGrosze',
    required: false,
    type: Number,
    minimum: 0,
    maximum: 2147483647,
  })
  @ApiQuery({
    name: 'cursor',
    required: false,
    type: String,
    description: 'start or nextCursor from the preceding response, without page',
  })
  @ApiQuery({ name: 'category', required: false, enum: SHOP_CATEGORIES })
  @ApiQuery({
    name: 'city',
    required: false,
    type: String,
    example: 'Warszawa',
    description: 'Only the offers of salons in this city',
  })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1, minimum: 1 })
  @ApiQuery({
    name: 'pageSize',
    required: false,
    type: Number,
    example: 24,
    minimum: 1,
    maximum: 50,
  })
  @ApiBuyerCountry
  @ApiZodResponse(publicShopListSchema)
  list(
    @Req() req: AppRequest,
    @Query(new ZodValidationPipe(publicShopQuerySchema.safeExtend(countryQuery.shape)))
    query: PublicShopQuery & CountryQuery,
  ): Promise<PublicShopListResponse> {
    this.limiter.hit(`public:shop:ip:${req.ip}`, 120, 60_000);
    return this.shop.list(query, { country: query.country, token: readClientToken(req) });
  }

  @Get('shop/products/:cardId')
  @ApiOperation({
    summary: 'One product of the "Sklep" tab with every salon offering it',
    description:
      'Task Q3. 404 unless some salon open for online booking sells it in the "Sklep" tab.',
  })
  @ApiBuyerCountry
  @ApiZodResponse(publicShopProductSchema)
  product(
    @Req() req: AppRequest,
    @Param('cardId', uuid('Product')) cardId: string,
    @Query(new ZodValidationPipe(countryQuery)) { country }: CountryQuery,
  ): Promise<PublicShopProductResponse> {
    this.limiter.hit(`public:shop:ip:${req.ip}`, 120, 60_000);
    return this.shop.product(cardId, { country, token: readClientToken(req) });
  }

  // ── Task Q3 (part 4): products put aside for a visit, by the "manage" link ──

  @Get('appointments/:token/products')
  @ApiOperation({
    summary: 'Products the client put aside for this visit, and what else they may add',
    description:
      'Task Q3 (part 4). By the "manage" link of the visit. `canChange` while the visit is confirmed and ahead; `available` lists "Produkty salonu" (empty once the visit cannot be changed).',
  })
  @ApiZodResponse(visitProductsSchema)
  visitProducts(
    @Req() req: AppRequest,
    @Param('token') token: string,
  ): Promise<VisitProductsResponse> {
    this.limiter.hit(`manage:ip:${req.ip}`, 60, 10 * 60_000);
    return this.reservations.byToken(token);
  }

  @Post('appointments/:token/products')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '"Odbiorę przy wizycie": put a product of the salon aside for this visit',
    description:
      'Task Q3 (part 4). Paid at the salon, no online payment. Only a product the salon shows to clients; more than the salon has left (after other clients’ reservations) → 409 OUT_OF_STOCK; a visit that started or is not confirmed → 409 TOO_LATE_TO_CHANGE.',
  })
  @ApiZodBody(reserveProductSchema)
  @ApiZodResponse(visitProductsSchema)
  reserve(
    @Req() req: AppRequest,
    @Param('token') token: string,
    @Body(new ZodValidationPipe(reserveProductSchema)) body: ReserveProductInput,
  ): Promise<VisitProductsResponse> {
    this.limiter.hit(`manage:ip:${req.ip}`, 60, 10 * 60_000);
    return this.reservations.reserveByToken(token, body);
  }

  @Get('appointments/:token/products/used')
  @ApiOperation({
    summary: '"Jak było?": products the specialist used at this visit, to put aside for the next',
    description:
      'Task Q3 (screen C). Products the specialist marked as used, at today’s price; `nextVisit` is the client’s next confirmed visit in this salon (null = none — the page offers "Umów kolejną wizytę" with `rebook`).',
  })
  @ApiZodResponse(usedProductsSchema)
  usedProducts(
    @Req() req: AppRequest,
    @Param('token') token: string,
  ): Promise<UsedProductsResponse> {
    this.limiter.hit(`manage:ip:${req.ip}`, 60, 10 * 60_000);
    return this.reservations.usedByToken(token);
  }

  @Post('appointments/:token/products/pickup')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Order a product used at this visit for collection and payment at the salon',
  })
  @ApiZodBody(reserveProductSchema)
  @ApiZodResponse(usedProductsSchema)
  pickup(
    @Req() req: AppRequest,
    @Param('token') token: string,
    @Body(new ZodValidationPipe(reserveProductSchema)) body: ReserveProductInput,
  ): Promise<UsedProductsResponse> {
    this.limiter.hit(`manage:ip:${req.ip}`, 60, 10 * 60_000);
    return this.reservations.pickupByToken(token, body);
  }

  @Post('appointments/:token/products/next')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '"Odłóż na następną wizytę": put a product used at this visit aside for the next one',
    description:
      'Task Q3 (screen C). Only a product marked as used at this visit (else 404); not enough left → 409 OUT_OF_STOCK. Already waiting on the next visit → nothing changes. Paid at the salon. Audit EJ fix: no next confirmed visit in this salon yet → the choice is kept on this visit (`reservedForNext` with `nextVisit` null) and the product is put aside on the next visit as soon as it is booked; a visit without a client card → 409 NO_NEXT_VISIT.',
  })
  @ApiZodBody(reserveProductSchema)
  @ApiZodResponse(usedProductsSchema)
  reserveForNext(
    @Req() req: AppRequest,
    @Param('token') token: string,
    @Body(new ZodValidationPipe(reserveProductSchema)) body: ReserveProductInput,
  ): Promise<UsedProductsResponse> {
    this.limiter.hit(`manage:ip:${req.ip}`, 60, 10 * 60_000);
    return this.reservations.reserveForNextByToken(token, body);
  }

  @Delete('appointments/:token/products/next/:productId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Undo "Odłóż na następną wizytę" chosen while there was no next visit yet',
    description: 'Audit EJ fix. Only a choice still waiting for the next visit; otherwise 404.',
  })
  @ApiZodResponse(usedProductsSchema)
  forgetNext(
    @Req() req: AppRequest,
    @Param('token') token: string,
    @Param('productId', uuid('Product')) productId: string,
  ): Promise<UsedProductsResponse> {
    this.limiter.hit(`manage:ip:${req.ip}`, 60, 10 * 60_000);
    return this.reservations.forgetNextByToken(token, productId);
  }

  @Delete('appointments/:token/products/:reservationId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'The client takes a product back (until the visit starts)',
    description: 'Task Q3 (part 4). Only a product still waiting; otherwise 404.',
  })
  @ApiZodResponse(visitProductsSchema)
  unreserve(
    @Req() req: AppRequest,
    @Param('token') token: string,
    @Param('reservationId', uuid('Reservation')) reservationId: string,
  ): Promise<VisitProductsResponse> {
    this.limiter.hit(`manage:ip:${req.ip}`, 60, 10 * 60_000);
    return this.reservations.cancelByToken(token, reservationId);
  }
}
