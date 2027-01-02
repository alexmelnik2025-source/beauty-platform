import { promoQuoteSchema } from './promo.schemas';
import { visitWishesInputSchema, type VisitWishesInput } from './visit-wishes';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Public } from '../auth/decorators';
import { setClientCookie, toPerson } from '../client/client-session';
import { notFound } from '../common/app-exception';
import { Idempotent } from '../common/idempotency.interceptor';
import { ApiZodBody, ApiZodResponse } from '../common/openapi';
import { RateLimiterService } from '../common/rate-limiter.service';
import type { AppRequest } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { APP_CONFIG, type AppConfig } from '../config/config';
import {
  attendanceSchema,
  holdPromoSchema,
  type HoldPromoInput,
  clientCancelSchema,
  clientRescheduleSchema,
  confirmSchema,
  createHoldSchema,
  releaseHoldSchema,
  sendCodeSchema,
  type ClientRescheduleInput,
  type ConfirmInput,
  type CreateHoldInput,
  type SendCodeInput,
} from './booking.schemas';
import {
  bookingConfirmedSchema,
  codeSentSchema,
  holdExtendedSchema,
  holdSchema,
  publicAppointmentSchema,
  type BookingConfirmedResponse,
  type CodeSentResponse,
  type HoldExtendedResponse,
  type HoldResponse,
  type PublicAppointmentResponse,
} from './public-booking.responses';
import { PublicBookingService } from './public-booking.service';

const holdIdPipe = new ParseUUIDPipe({ exceptionFactory: () => notFound('Hold') });
const MINUTE = 60_000;

@ApiTags('public booking')
@Public()
@Controller('public')
export class PublicBookingController {
  private readonly secureCookies: boolean;

  constructor(
    private readonly booking: PublicBookingService,
    private readonly limiter: RateLimiterService,
    @Inject(APP_CONFIG) config: AppConfig,
  ) {
    this.secureCookies = config.NODE_ENV === 'production';
  }

  @Post('locations/:slug/holds')
  @Idempotent()
  @ApiOperation({
    summary: '1. Hold a slot for 10 minutes',
    description:
      'start = a slot "start" from the availability list. Omit staffId for "any staff member". Send releaseHoldToken to free a previous hold. ' +
      'The same specialist and time again counts as an extension (see …/extend): after 10 of them ' +
      '409 SLOT_TAKEN with details releaseHoldToken: HOLD_NOT_EXTENDABLE, and the previous hold stays.',
  })
  @ApiZodBody(createHoldSchema)
  @ApiZodResponse(holdSchema, HttpStatus.CREATED)
  createHold(
    @Req() req: AppRequest,
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(createHoldSchema)) body: CreateHoldInput,
  ): Promise<HoldResponse> {
    return this.booking.createHold(slug, body, req.ip ?? 'unknown');
  }

  @Post('holds/:holdId/code')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: '2. Send contact details; a 6-digit code goes by email or SMS',
    description:
      'Call again to resend (at most 3 codes per hold). The code never outlives the hold. ' +
      'codeChannel=sms sends it to the phone when the salon page lists sms in codeChannels; ' +
      'an SMS code confirms the phone, not the email (no "My visits" sign-in on confirm).',
  })
  @ApiZodBody(sendCodeSchema)
  @ApiZodResponse(codeSentSchema, HttpStatus.ACCEPTED)
  sendCode(
    @Req() req: AppRequest,
    @Param('holdId', holdIdPipe) holdId: string,
    @Body(new ZodValidationPipe(sendCodeSchema)) body: SendCodeInput,
  ): Promise<CodeSentResponse> {
    this.limiter.hit(`code:ip:${req.ip}`, 20, 60 * MINUTE);
    return this.booking.sendCode(holdId, body, req.ip ?? null);
  }

  @Post('holds/:holdId/promo-code')
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(holdPromoSchema)
  @ApiZodResponse(promoQuoteSchema)
  previewPromo(
    @Req() req: AppRequest,
    @Param('holdId', holdIdPipe) id: string,
    @Body(new ZodValidationPipe(holdPromoSchema)) body: HoldPromoInput,
  ) {
    this.booking.limitPromoAttempts(req.ip);
    return this.booking.previewPromo(id, body.holdToken, body.code);
  }

  @Post('holds/:holdId/confirm')
  @HttpCode(HttpStatus.OK)
  @Idempotent({ once: 'session' })
  @ApiOperation({
    summary: '3. Confirm with the code — the appointment is booked',
    description:
      'Returns manageToken for the "manage my appointment" link (also sent by email). ' +
      'signIn=true (web): also signs the client in to "My visits" on this device — the session ' +
      'cookie is set and signedIn is true; accountCreated says the email had no account before. ' +
      'With clientType=mobile (the client app) the session comes in `session` instead, once, and ' +
      'the visit counts as booked in the app. Only after a code sent by email. ' +
      '"Dodaj produkt do wizyty": products (optional, up to 10) are put aside for the visit; ' +
      'the response lists what happened to each, and the booking succeeds even if some could not be.',
  })
  @ApiZodBody(confirmSchema)
  @ApiZodResponse(bookingConfirmedSchema)
  async confirm(
    @Req() req: AppRequest,
    @Res({ passthrough: true }) res: Response,
    @Param('holdId', holdIdPipe) holdId: string,
    @Body(new ZodValidationPipe(confirmSchema)) body: ConfirmInput,
  ): Promise<BookingConfirmedResponse> {
    if (body.promoCode) {
      this.booking.limitPromoAttempts(req.ip);
    }
    this.limiter.hit(`confirm:ip:${req.ip}`, 30, 10 * MINUTE);
    const { appointment, manageToken, clientSession, products } = await this.booking.confirm(
      holdId,
      body,
      req.header('user-agent') ?? null,
    );
    // The website's session token never goes into the body; the app's is not stored with the
    // idempotent response (`once`), so it is given only to whoever entered the code.
    const mobile = body.clientType === 'mobile';
    if (clientSession && !mobile) {
      setClientCookie(res, clientSession.token, clientSession.expiresAt, this.secureCookies);
    }
    return {
      appointment,
      manageToken,
      signedIn: clientSession !== null,
      accountCreated: clientSession?.created ?? false,
      ...(clientSession && mobile
        ? {
            session: {
              token: clientSession.token,
              expiresAt: clientSession.expiresAt.toISOString(),
              person: toPerson(clientSession.person),
            },
          }
        : {}),
      ...(products ? { products } : {}),
    };
  }

  @Post('holds/:holdId/extend')
  @HttpCode(HttpStatus.OK)
  @Idempotent()
  @ApiOperation({
    summary: 'Keep the held slot for 10 more minutes from now (at most 10 times)',
    description:
      'Offered 2 minutes before the hold ends. A code already sent stays valid until the new end; ' +
      'its attempts and sends are not given back. A second tap right after the first changes ' +
      'nothing. 410 HOLD_EXPIRED when the hold is over, 409 HOLD_NOT_EXTENDABLE after 10 times ' +
      'or when the visit should have started already; the hold then keeps its end.',
  })
  @ApiZodBody(releaseHoldSchema)
  @ApiZodResponse(holdExtendedSchema)
  extend(
    @Req() req: AppRequest,
    @Param('holdId', holdIdPipe) holdId: string,
    @Body(new ZodValidationPipe(releaseHoldSchema)) body: { holdToken: string },
  ): Promise<HoldExtendedResponse> {
    // A hold needs this once in 10 minutes, so one address keeps about 15 of them extended.
    this.limiter.hit(`hold:extend:ip:${req.ip}`, 15, 10 * MINUTE);
    return this.booking.extendHold(holdId, body.holdToken);
  }

  @Post('holds/:holdId/release')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Give the held slot back (client closed the form)' })
  @ApiZodBody(releaseHoldSchema)
  release(
    @Param('holdId', holdIdPipe) holdId: string,
    @Body(new ZodValidationPipe(releaseHoldSchema)) body: { holdToken: string },
  ): Promise<void> {
    return this.booking.releaseHold(holdId, body.holdToken);
  }

  @Get('appointments/:token')
  @ApiOperation({ summary: 'The appointment behind a "manage" link' })
  @ApiZodResponse(publicAppointmentSchema)
  get(@Req() req: AppRequest, @Param('token') token: string): Promise<PublicAppointmentResponse> {
    this.limiter.hit(`manage:ip:${req.ip}`, 60, 10 * MINUTE);
    return this.booking.getByToken(token);
  }

  @Post('appointments/:token/attendance')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'The client confirms attendance at the time shown in the reminder' })
  @ApiZodBody(attendanceSchema)
  confirmAttendance(
    @Req() req: AppRequest,
    @Param('token') token: string,
    @Body(new ZodValidationPipe(attendanceSchema)) body: { start: number },
  ) {
    this.limiter.hit(`manage:ip:${req.ip}`, 60, 10 * MINUTE);
    return this.booking.confirmAttendance(token, body.start);
  }

  @Put('appointments/:token/wishes')
  @ApiOperation({
    summary: 'Client changes the visit wishes (task 80), until the visit starts',
    description:
      'Answers to questions the salon does not ask are ignored; they are also remembered for the next booking. 409 TOO_LATE_TO_CHANGE once the visit has started.',
  })
  @ApiZodBody(visitWishesInputSchema)
  @ApiZodResponse(publicAppointmentSchema)
  updateWishes(
    @Req() req: AppRequest,
    @Param('token') token: string,
    @Body(new ZodValidationPipe(visitWishesInputSchema)) body: VisitWishesInput,
  ): Promise<PublicAppointmentResponse> {
    this.limiter.hit(`manage:ip:${req.ip}`, 60, 10 * MINUTE);
    return this.booking.updateWishesByToken(token, body);
  }

  @Post('appointments/:token/cancel')
  @HttpCode(HttpStatus.OK)
  @Idempotent()
  @ApiOperation({ summary: 'Client cancels (until the salon’s deadline, default 2 h before)' })
  @ApiZodBody(clientCancelSchema)
  @ApiZodResponse(publicAppointmentSchema)
  cancel(
    @Req() req: AppRequest,
    @Param('token') token: string,
    @Body(new ZodValidationPipe(clientCancelSchema)) body: { reason?: string },
  ): Promise<PublicAppointmentResponse> {
    this.limiter.hit(`manage:ip:${req.ip}`, 60, 10 * MINUTE);
    return this.booking.cancelByToken(token, body.reason);
  }

  @Post('appointments/:token/reschedule')
  @HttpCode(HttpStatus.OK)
  @Idempotent()
  @ApiOperation({ summary: 'Client moves the appointment to another free time' })
  @ApiZodBody(clientRescheduleSchema)
  @ApiZodResponse(publicAppointmentSchema)
  reschedule(
    @Req() req: AppRequest,
    @Param('token') token: string,
    @Body(new ZodValidationPipe(clientRescheduleSchema)) body: ClientRescheduleInput,
  ): Promise<PublicAppointmentResponse> {
    this.limiter.hit(`manage:ip:${req.ip}`, 60, 10 * MINUTE);
    return this.booking.rescheduleByToken(token, body);
  }
}
