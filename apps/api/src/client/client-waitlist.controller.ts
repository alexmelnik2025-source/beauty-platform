import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import { notFound } from '../common/app-exception';
import { ApiZodBody, ApiZodResponse } from '../common/openapi';
import { RateLimiterService } from '../common/rate-limiter.service';
import type { AppRequest } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import {
  clientWaitlistEntrySchema,
  clientWaitlistSchema,
  waitlistJoinedSchema,
  type ClientWaitlistEntryResponse,
  type ClientWaitlistResponse,
  type WaitlistJoinedResponse,
} from '../waitlist/waitlist.responses';
import {
  acceptWaitlistOfferSchema,
  clientJoinWaitlistSchema,
  type AcceptWaitlistOfferInput,
  type ClientJoinWaitlistInput,
} from '../waitlist/waitlist.schemas';
import { WaitlistService } from '../waitlist/waitlist.service';
import { ClientGuard, CurrentClient } from './client-auth';
import type { ClientAuth } from './client.service';

const idPipe = new ParseUUIDPipe({ exceptionFactory: () => notFound('Waiting list entry') });

/** Task 51: the waiting list (task 50) in the client app — with the signed-in client's email. */
@ApiTags('client app')
@Public()
@UseGuards(ClientGuard)
@ApiBearerAuth()
@Controller('client/waitlist')
export class ClientWaitlistController {
  constructor(
    private readonly waitlist: WaitlistService,
    private readonly limiter: RateLimiterService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'My waiting lists in every salon',
    description: 'Days from today on (salon time zone), soonest first; left/removed are not shown.',
  })
  @ApiZodResponse(clientWaitlistSchema)
  list(@CurrentClient() client: ClientAuth): Promise<ClientWaitlistResponse> {
    return this.waitlist.listForClient(client.email);
  }

  @Post('locations/:slug')
  @ApiOperation({
    summary: 'Tell me when a time becomes free (a full day), with my email',
    description:
      'Same rules as the booking page: 409 SLOTS_AVAILABLE, 409 WAITLIST_LIMIT, 400 WAITLIST_DATE. ' +
      'windowFrom/windowTo ("od – do"): only free times inside it count. Owner 08.12.2026: a freed ' +
      'time is held for you to confirm (push + email); `autoBook` is ignored.',
  })
  @ApiZodBody(clientJoinWaitlistSchema)
  @ApiZodResponse(waitlistJoinedSchema, HttpStatus.CREATED)
  join(
    @Req() req: AppRequest,
    @CurrentClient() client: ClientAuth,
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(clientJoinWaitlistSchema)) body: ClientJoinWaitlistInput,
  ): Promise<WaitlistJoinedResponse> {
    return this.waitlist.joinAsClient(
      client.email,
      slug,
      body,
      req.ip ?? 'unknown',
      client.clientType === 'mobile',
    );
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Leave one of my waiting lists (404 for anyone else’s)' })
  @ApiZodResponse(clientWaitlistEntrySchema)
  cancel(
    @CurrentClient() client: ClientAuth,
    @Param('id', idPipe) id: string,
  ): Promise<ClientWaitlistEntryResponse> {
    return this.waitlist.cancelForClient(client.email, id);
  }

  @Post(':id/confirm')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Take the time held for me: it becomes a booked visit (owner 08.12.2026)',
    description:
      'Own entries only (404 for anyone else’s). 410 OFFER_GONE: the time is no longer held ' +
      '(not answered in time, declined, left); 400 PHONE_REQUIRED: the list had no phone, send ' +
      'one. Confirming twice is fine.',
  })
  @ApiZodBody(acceptWaitlistOfferSchema)
  @ApiZodResponse(clientWaitlistEntrySchema)
  confirm(
    @CurrentClient() client: ClientAuth,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(acceptWaitlistOfferSchema)) body: AcceptWaitlistOfferInput,
  ): Promise<ClientWaitlistEntryResponse> {
    this.limiter.hit(`client-waitlist:${client.personId}`, 60, 10 * 60_000);
    return this.waitlist.confirmForClient(client.email, id, body, client.clientType === 'mobile');
  }

  @Post(':id/decline')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Say no to the time held for me; I stay on the list for other times',
    description:
      'Own entries only (404 for anyone else’s). The time goes to the next client in the queue. ' +
      'Twice is fine; leaving the list is POST …/cancel.',
  })
  @ApiZodResponse(clientWaitlistEntrySchema)
  decline(
    @CurrentClient() client: ClientAuth,
    @Param('id', idPipe) id: string,
  ): Promise<ClientWaitlistEntryResponse> {
    this.limiter.hit(`client-waitlist:${client.personId}`, 60, 10 * 60_000);
    return this.waitlist.declineForClient(client.email, id);
  }
}
