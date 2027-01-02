import { Body, Controller, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import { ApiZodBody, ApiZodResponse } from '../common/openapi';
import { RateLimiterService } from '../common/rate-limiter.service';
import type { AppRequest } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import {
  offersSchema,
  offersSearchSchema,
  suggestionsSchema,
  suggestionsSearchSchema,
  type OffersResponse,
  type OffersSearchInput,
  type SuggestionsInput,
  type SuggestionsResponse,
} from './offers.schemas';
import { OffersService } from './offers.service';
import { SuggestionsService } from './suggestions.service';

/** Owner 02.01.2027: find a specialist for a service, a price, a place and a free time at once. */
@ApiTags('public')
@Public()
@Controller('public/offers')
export class OffersController {
  constructor(
    private readonly offers: OffersService,
    private readonly suggestions: SuggestionsService,
    private readonly limiter: RateLimiterService,
  ) {}

  @Post('search')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Specialists who do the service at the price, place and time asked for',
    description:
      'Reads only (POST keeps the client’s place out of the addresses that web servers log). One ' +
      'result = one specialist with one of their services; every condition is met by that pair. ' +
      'The times are those the booking page offers.',
  })
  @ApiZodBody(offersSearchSchema)
  @ApiZodResponse(offersSchema)
  search(
    @Req() req: AppRequest,
    @Body(new ZodValidationPipe(offersSearchSchema)) body: OffersSearchInput,
  ): Promise<OffersResponse> {
    this.limiter.hit(`public:offers:ip:${req.ip}`, 120, 60_000);
    return this.offers.search(body);
  }

  @Post('suggestions')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'While typing: services, specialists and salons',
    description: 'Reads only; what is typed is not kept. The search history stays on the phone.',
  })
  @ApiZodBody(suggestionsSearchSchema)
  @ApiZodResponse(suggestionsSchema)
  suggest(
    @Req() req: AppRequest,
    @Body(new ZodValidationPipe(suggestionsSearchSchema)) body: SuggestionsInput,
  ): Promise<SuggestionsResponse> {
    this.limiter.hit(`public:suggestions:ip:${req.ip}`, 300, 60_000);
    return this.suggestions.suggest(body.q);
  }
}
