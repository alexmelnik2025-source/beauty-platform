import { promoQuoteSchema, applyPromoSchema, type PromoRequest } from '../booking/promo.schemas';
import { z } from 'zod';
import { visitBonusSchema } from './client.responses';
import {
  releaseHoldSchema,
  holdPromoSchema,
  type HoldPromoInput,
} from '../booking/booking.schemas';
import { visitWishesInputSchema, type VisitWishesInput } from '../booking/visit-wishes';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Public } from '../auth/decorators';
import {
  clientCancelSchema,
  clientRescheduleSchema,
  type ClientRescheduleInput,
} from '../booking/booking.schemas';
import { notFound } from '../common/app-exception';
import { Idempotent } from '../common/idempotency.interceptor';
import { ApiZodBody, ApiZodResponse } from '../common/openapi';
import { RateLimiterService } from '../common/rate-limiter.service';
import type { AppRequest } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { clearClientCookie, ClientGuard, CurrentClient, setClientCookie } from './client-auth';
import { visitCouponsSchema, type VisitCouponsResponse } from '../booking/booking.responses';
import { signedInConfirmSchema, type SignedInConfirmInput } from '../booking/booking.schemas';
import {
  bookingConfirmedSchema,
  type BookingConfirmedResponse,
} from '../booking/public-booking.responses';
import { PublicBookingService } from '../booking/public-booking.service';
import {
  visitPhotoListSchema,
  type VisitPhotoListResponse,
} from '../booking/visit-photos.responses';
import {
  clientApplyCouponSchema,
  listClientAppointmentsSchema,
  requestClientCodeSchema,
  updatePersonSchema,
  verifyClientCodeSchema,
  type ClientApplyCouponInput,
  type ListClientAppointmentsInput,
  type RequestClientCodeInput,
  type UpdatePersonInput,
  type VerifyClientCodeInput,
} from './client.schemas';
import {
  clientAppointmentListSchema,
  clientAppointmentSchema,
  clientCodeSentSchema,
  clientContactSchema,
  clientPersonSchema,
  clientSignInSchema,
  clientVisitSummarySchema,
  type ClientAppointmentResponse,
  type ClientContactResponse,
  type ClientSignInResponse,
  type ClientVisitSummaryResponse,
  type PersonResponse,
} from './client.responses';
import { ClientService, type ClientAuth } from './client.service';
import { clientLoyaltySchema, type ClientLoyaltyResponse } from './client-loyalty.responses';
import { ClientLoyaltyService } from './client-loyalty.service';
import { clientExportSchema, type ClientExportResponse } from './client-export.responses';
import { ClientExportService } from './client-export.service';

const reserveBonusSchema = z.strictObject({
  amountGrosze: z.number().int().min(0).max(10_000_000),
});
const MINUTE = 60_000;
const idPipe = new ParseUUIDPipe({ exceptionFactory: () => notFound('Appointment') });
const holdIdPipe = new ParseUUIDPipe({ exceptionFactory: () => notFound('Hold') });
const photoPipe = new ParseUUIDPipe({ exceptionFactory: () => notFound('Photo') });

/** "My visits" — the client app. Separate sign-in from salon accounts. */
@ApiTags('client app')
@Public()
@Controller('client')
export class ClientController {
  private readonly secureCookies: boolean;

  constructor(
    private readonly clients: ClientService,
    private readonly loyalty: ClientLoyaltyService,
    private readonly exports: ClientExportService,
    private readonly limiter: RateLimiterService,
    private readonly booking: PublicBookingService,
    @Inject(APP_CONFIG) config: AppConfig,
  ) {
    this.secureCookies = config.NODE_ENV === 'production';
  }

  @Post('auth/code')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Email a 6-digit sign-in code',
    description:
      'Always 202, whether or not the address has visits. A new code replaces the previous one.',
  })
  @ApiZodBody(requestClientCodeSchema)
  @ApiZodResponse(clientCodeSentSchema, HttpStatus.ACCEPTED)
  requestCode(
    @Req() req: AppRequest,
    @Body(new ZodValidationPipe(requestClientCodeSchema)) body: RequestClientCodeInput,
  ): Promise<{ codeExpiresAt: string }> {
    this.limiter.hit(`client-code:ip:${req.ip}`, 20, 60 * MINUTE);
    return this.clients.requestCode(body);
  }

  @Post('auth/verify')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Sign in with the code',
    description:
      'clientType=web: the session is an httpOnly cookie (90 days). clientType=mobile: the token is returned in the body.',
  })
  @ApiZodBody(verifyClientCodeSchema)
  @ApiZodResponse(clientSignInSchema)
  async verify(
    @Req() req: AppRequest,
    @Res({ passthrough: true }) res: Response,
    @Body(new ZodValidationPipe(verifyClientCodeSchema)) body: VerifyClientCodeInput,
  ): Promise<ClientSignInResponse> {
    this.limiter.hit(`client-verify:ip:${req.ip}`, 30, 10 * MINUTE);
    const issued = await this.clients.verifyCode(body, req.header('user-agent') ?? null);
    const response: ClientSignInResponse = {
      person: issued.person,
      expiresAt: issued.expiresAt.toISOString(),
    };
    if (body.clientType === 'mobile') return { ...response, token: issued.token };
    setClientCookie(res, issued.token, issued.expiresAt, this.secureCookies);
    return response;
  }

  @Post('auth/logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(ClientGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Sign out of this device' })
  async logout(
    @CurrentClient() client: ClientAuth,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.clients.signOut(client);
    clearClientCookie(res, this.secureCookies);
  }

  @Get('me')
  @UseGuards(ClientGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'The signed-in client' })
  @ApiZodResponse(clientPersonSchema)
  me(@CurrentClient() client: ClientAuth): Promise<PersonResponse> {
    return this.clients.me(client);
  }

  @Get('me/contact')
  @UseGuards(ClientGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Name and phone to fill in the booking form (task 180d)',
    description:
      "The signed-in client's email, and the name and phone of the salon card of that email changed last.",
  })
  @ApiZodResponse(clientContactSchema)
  contact(@CurrentClient() client: ClientAuth): Promise<ClientContactResponse> {
    return this.clients.contact(client);
  }

  @Get('me/summary')
  @UseGuards(ClientGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'How my visits went, in all salons (task 292)',
    description:
      'Visits that took place, in how many salons, since when, and what the paid visits cost per currency.',
  })
  @ApiZodResponse(clientVisitSummarySchema)
  summary(@CurrentClient() client: ClientAuth): Promise<ClientVisitSummaryResponse> {
    return this.clients.summary(client);
  }

  @Patch('me')
  @UseGuards(ClientGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Change the language of the client app and emails, the visit summary setting, my birthday',
    description:
      '`receiveVisitSummary: false` = no «Czym Cię stylizowaliśmy» (products used at a visit) by email or push. ' +
      '`birthday` ("MM-DD", no year; null removes it) is also written to every salon card with the client’s email (not to erased ones) and to cards the client’s later bookings create; a salon may still change its own card afterwards — the latest change of a card wins.',
  })
  @ApiZodBody(updatePersonSchema)
  @ApiZodResponse(clientPersonSchema)
  updateMe(
    @CurrentClient() client: ClientAuth,
    @Body(new ZodValidationPipe(updatePersonSchema)) body: UpdatePersonInput,
  ): Promise<PersonResponse> {
    return this.clients.updateMe(client, body);
  }

  @Post('holds/:holdId/promo-code')
  @HttpCode(HttpStatus.OK)
  @UseGuards(ClientGuard)
  @ApiBearerAuth()
  @ApiZodBody(holdPromoSchema)
  @ApiZodResponse(promoQuoteSchema)
  previewPromo(
    @Req() req: AppRequest,
    @CurrentClient() client: ClientAuth,
    @Param('holdId', holdIdPipe) id: string,
    @Body(new ZodValidationPipe(holdPromoSchema)) body: HoldPromoInput,
  ) {
    this.booking.limitPromoAttempts(req.ip, client.personId);
    return this.booking.previewPromo(id, body.holdToken, body.code, client.email);
  }

  @Post('holds/:holdId/confirm')
  @HttpCode(HttpStatus.OK)
  @Idempotent()
  @UseGuards(ClientGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Book a held time without a code (task 180e)',
    description:
      'For a client signed in to "My visits": the session proved the email, so no code is sent. ' +
      'The email comes from the session. Same rules as the code step (salon terms, cancellation ' +
      'guard, wishes, emails); signedIn is always true. Loyalty (owner 30.11.2026): only a visit ' +
      'confirmed here with a session of the client app (clientType "mobile", Bearer token) earns ' +
      "stamps or points; a website (cookie) session or the hold's channel never do, the code step " +
      'only when it signs the app in (clientType "mobile"). ' +
      '"Dodaj produkt do wizyty": products (optional, up to 10) are put aside for the visit, as ' +
      'in the code step; the response lists what happened to each.',
  })
  @ApiZodBody(signedInConfirmSchema)
  @ApiZodResponse(bookingConfirmedSchema)
  async confirmHold(
    @Req() req: AppRequest,
    @CurrentClient() client: ClientAuth,
    @Param('holdId', holdIdPipe) holdId: string,
    @Body(new ZodValidationPipe(signedInConfirmSchema)) body: SignedInConfirmInput,
  ): Promise<BookingConfirmedResponse> {
    if (body.promoCode) {
      this.booking.limitPromoAttempts(req.ip, client.personId);
    }
    this.limiter.hit(`confirm:ip:${req.ip}`, 30, 10 * MINUTE);
    const { appointment, manageToken, products } = await this.booking.confirmSignedIn(
      holdId,
      body,
      client.email,
      req.ip ?? null,
      // Owner's rule 30.11.2026: earning is decided by the session the server issued, not by
      // anything in the request (the hold's channel is only for "Skąd przyszli").
      client.clientType === 'mobile',
    );
    return {
      appointment,
      manageToken,
      signedIn: true,
      accountCreated: false,
      ...(products ? { products } : {}),
    };
  }

  @Get('loyalty')
  @UseGuards(ClientGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'My bonuses in all salons',
    description:
      'Stamps or points, rewards and how much is missing, coupons and history in every salon where the client has a card with the confirmed email and the program is on (or a coupon is still usable).',
  })
  @ApiZodResponse(clientLoyaltySchema)
  loyaltyCards(@CurrentClient() client: ClientAuth): Promise<ClientLoyaltyResponse> {
    return this.loyalty.list(client);
  }

  @Get('export')
  @UseGuards(ClientGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Download my data (GDPR access and portability)',
    description:
      'Everything the salons keep about the client, found by the confirmed email: the card in each salon, consents, visits and loyalty. Without the salon’s internal notes and tags or who on the team did what.',
  })
  @ApiZodResponse(clientExportSchema)
  async exportData(
    @CurrentClient() client: ClientAuth,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ClientExportResponse> {
    const body = await this.exports.export(client);
    // Task 616: the same as the salon's export — a file, never cached.
    res.setHeader('Content-Disposition', 'attachment; filename="my-data.json"');
    res.setHeader('Cache-Control', 'private, no-store');
    return body;
  }

  @Get('appointments')
  @UseGuards(ClientGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'My visits in all salons',
    description:
      'Found by the confirmed email of the client. scope=upcoming (soonest first) or past (latest 50).',
  })
  @ApiZodResponse(clientAppointmentListSchema)
  list(
    @CurrentClient() client: ClientAuth,
    @Query(new ZodValidationPipe(listClientAppointmentsSchema)) query: ListClientAppointmentsInput,
  ): Promise<{ items: ClientAppointmentResponse[] }> {
    return this.clients.list(client, query);
  }

  @Get('appointments/:id')
  @UseGuards(ClientGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'One of my visits' })
  @ApiZodResponse(clientAppointmentSchema)
  get(
    @CurrentClient() client: ClientAuth,
    @Param('id', idPipe) id: string,
  ): Promise<ClientAppointmentResponse> {
    return this.clients.get(client, id);
  }

  @Post('appointments/:id/cancel')
  @HttpCode(HttpStatus.OK)
  @Idempotent()
  @UseGuards(ClientGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Cancel (until the salon’s deadline, default 2 h before)' })
  @ApiZodBody(clientCancelSchema)
  @ApiZodResponse(clientAppointmentSchema)
  cancel(
    @CurrentClient() client: ClientAuth,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(clientCancelSchema)) body: { reason?: string },
  ): Promise<ClientAppointmentResponse> {
    return this.clients.cancel(client, id, body.reason);
  }

  @Post('appointments/:id/reschedule')
  @HttpCode(HttpStatus.OK)
  @Idempotent()
  @UseGuards(ClientGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Move to another free time',
    description: 'start = a slot from GET /v1/public/locations/{slug}/availability.',
  })
  @ApiZodBody(clientRescheduleSchema)
  @ApiZodResponse(clientAppointmentSchema)
  reschedule(
    @CurrentClient() client: ClientAuth,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(clientRescheduleSchema)) body: ClientRescheduleInput,
  ): Promise<ClientAppointmentResponse> {
    return this.clients.reschedule(client, id, body);
  }

  @Put('appointments/:id/wishes')
  @UseGuards(ClientGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Change the visit wishes (task 80), until the visit starts',
    description: '409 TOO_LATE_TO_CHANGE once the visit has started.',
  })
  @ApiZodBody(visitWishesInputSchema)
  @ApiZodResponse(clientAppointmentSchema)
  updateWishes(
    @CurrentClient() client: ClientAuth,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(visitWishesInputSchema)) body: VisitWishesInput,
  ): Promise<ClientAppointmentResponse> {
    return this.clients.updateWishes(client, id, body);
  }

  @Get('appointments/:id/photos')
  @UseGuards(ClientGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'My example photos for the visit (task 80j, "Pokaż, co chcesz")' })
  @ApiZodResponse(visitPhotoListSchema)
  photos(
    @CurrentClient() client: ClientAuth,
    @Param('id', idPipe) id: string,
  ): Promise<VisitPhotoListResponse> {
    return this.clients.photos(client, id);
  }

  @Delete('appointments/:id/photos/:photoId')
  @UseGuards(ClientGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Remove one of my example photos before the visit (task 80j)',
    description: '409 TOO_LATE_TO_CHANGE once the visit has started.',
  })
  removePhoto(
    @CurrentClient() client: ClientAuth,
    @Param('id', idPipe) id: string,
    @Param('photoId', photoPipe) photoId: string,
  ): Promise<void> {
    return this.clients.removePhoto(client, id, photoId);
  }

  @Post('holds/:holdId/bonus')
  @HttpCode(HttpStatus.OK)
  @UseGuards(ClientGuard)
  @ApiBearerAuth()
  @ApiZodBody(releaseHoldSchema)
  @ApiZodResponse(visitBonusSchema)
  holdBonus(
    @CurrentClient() client: ClientAuth,
    @Param('holdId', holdIdPipe) id: string,
    @Body(new ZodValidationPipe(releaseHoldSchema)) body: { holdToken: string },
  ) {
    return this.booking.holdBonus(id, body.holdToken, client.email);
  }

  @Put('appointments/:id/bonus')
  @UseGuards(ClientGuard)
  @ApiBearerAuth()
  @ApiZodBody(reserveBonusSchema)
  @ApiZodResponse(clientAppointmentSchema)
  reserveBonus(
    @CurrentClient() client: ClientAuth,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(reserveBonusSchema)) body: { amountGrosze: number },
  ) {
    return this.clients.reserveBonus(client, id, body.amountGrosze);
  }

  @Put('appointments/:id/promo-code')
  @UseGuards(ClientGuard)
  @ApiBearerAuth()
  @ApiZodBody(applyPromoSchema)
  @ApiZodResponse(clientAppointmentSchema)
  usePromo(
    @Req() req: AppRequest,
    @CurrentClient() client: ClientAuth,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(applyPromoSchema)) body: PromoRequest,
  ) {
    this.booking.limitPromoAttempts(req.ip, client.personId);
    return this.clients.usePromo(client, id, body);
  }

  @Get('appointments/:id/coupons')
  @UseGuards(ClientGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'My coupons in this salon: used on the visit, and the others with what each takes off',
  })
  @ApiZodResponse(visitCouponsSchema)
  coupons(
    @CurrentClient() client: ClientAuth,
    @Param('id', idPipe) id: string,
  ): Promise<VisitCouponsResponse> {
    return this.clients.coupons(client, id);
  }

  @Post('appointments/:id/coupons')
  @HttpCode(HttpStatus.OK)
  @UseGuards(ClientGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Use one of my coupons on an upcoming visit (until the salon’s deadline)',
    description:
      "409 TOO_LATE_TO_CHANGE after the deadline; the salon's rules as for the salon (COUPON_NOT_FOR_SERVICE, COUPON_NOT_COMBINABLE, COUPON_NO_DISCOUNT, COUPON_EXPIRED, COUPON_NOT_ACTIVE).",
  })
  @ApiZodBody(clientApplyCouponSchema)
  @ApiZodResponse(clientAppointmentSchema)
  applyCoupon(
    @CurrentClient() client: ClientAuth,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(clientApplyCouponSchema)) body: ClientApplyCouponInput,
  ): Promise<ClientAppointmentResponse> {
    return this.clients.applyCoupon(client, id, body);
  }

  @Post('appointments/:id/coupons/:couponId/remove')
  @HttpCode(HttpStatus.OK)
  @UseGuards(ClientGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Take a coupon off an upcoming visit (until the salon’s deadline)' })
  @ApiZodResponse(clientAppointmentSchema)
  removeCoupon(
    @CurrentClient() client: ClientAuth,
    @Param('id', idPipe) id: string,
    @Param('couponId', new ParseUUIDPipe({ exceptionFactory: () => notFound('Coupon') }))
    couponId: string,
  ): Promise<ClientAppointmentResponse> {
    return this.clients.removeCoupon(client, id, couponId);
  }
}
