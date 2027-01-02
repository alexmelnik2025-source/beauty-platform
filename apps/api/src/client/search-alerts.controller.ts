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
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import { notFound } from '../common/app-exception';
import { ApiZodBody, ApiZodResponse } from '../common/openapi';
import { RateLimiterService } from '../common/rate-limiter.service';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { createSearchAlertSchema, type CreateSearchAlertInput } from '../search/offers.schemas';
import { ClientGuard, CurrentClient } from './client-auth';
import type { ClientAuth } from './client.service';
import {
  searchAlertSchema,
  searchAlertsSchema,
  type SearchAlertResponse,
  type SearchAlertsResponse,
} from './search-alerts.responses';
import { SearchAlertsService } from './search-alerts.service';

const idPipe = new ParseUUIDPipe({ exceptionFactory: () => notFound('Search alert') });

/** "Powiadom mnie": tell me once when somebody is free for the search that found nobody. */
@ApiTags('client app')
@Public()
@UseGuards(ClientGuard)
@ApiBearerAuth()
@Controller('client/search-alerts')
export class SearchAlertsController {
  constructor(
    private readonly alerts: SearchAlertsService,
    private readonly limiter: RateLimiterService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'My search alerts whose day is not over' })
  @ApiZodResponse(searchAlertsSchema)
  list(@CurrentClient() client: ClientAuth): Promise<SearchAlertsResponse> {
    return this.alerts.list(client);
  }

  @Post()
  @ApiOperation({
    summary: 'Tell me once when somebody becomes free for this search',
    description:
      'The same conditions as the search, with a day. The client’s place is used once to choose ' +
      'the specialists and is not stored. The same conditions again give the same alert. 409 ' +
      'OFFERS_AVAILABLE: somebody is free now; 409 NOBODY_TO_WATCH: nobody meets the other ' +
      'conditions, whatever the time; 409 TOO_MANY_ALERTS over 5; 400 ALERT_DATE: a day that is over.',
  })
  @ApiZodBody(createSearchAlertSchema)
  @ApiZodResponse(searchAlertSchema, HttpStatus.CREATED)
  create(
    @CurrentClient() client: ClientAuth,
    @Body(new ZodValidationPipe(createSearchAlertSchema)) body: CreateSearchAlertInput,
  ): Promise<SearchAlertResponse> {
    this.limiter.hit(`client-search-alerts:${client.personId}`, 20, 10 * 60_000);
    return this.alerts.create(client, body);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Cancel a search alert (no error if it is not there)' })
  remove(@CurrentClient() client: ClientAuth, @Param('id', idPipe) id: string): Promise<void> {
    return this.alerts.cancel(client, id);
  }
}
