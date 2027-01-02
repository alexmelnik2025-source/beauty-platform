import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentAuth } from '../auth/decorators';
import { notFound } from '../common/app-exception';
import { Idempotent } from '../common/idempotency.interceptor';
import { ApiZodBody, ApiZodResponse } from '../common/openapi';
import { RateLimiterService } from '../common/rate-limiter.service';
import type { AuthContext, MembershipContext } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import {
  CurrentMembership,
  MembershipGuard,
  RequireGrant,
  RequireRoles,
} from '../organizations/membership.guard';
import { CSV_LOCALES } from '../reports/visits-csv';
import {
  cashOutGiftVoucherSchema,
  createGiftVoucherSchema,
  giftVoucherCodeSchema,
  giftVoucherDetailsSchema,
  giftVoucherListSchema,
  giftVoucherSchema,
  redeemGiftVoucherSchema,
  type CashOutGiftVoucherInput,
  type CreateGiftVoucherInput,
  type GiftVoucherDetailsResponse,
  type GiftVoucherListResponse,
  type GiftVoucherResponse,
  type RedeemGiftVoucherInput,
  type UpdateGiftVoucherInput,
  updateGiftVoucherSchema,
  type VisitVoucherBalanceResponse,
  visitVoucherBalanceSchema,
  type VisitVoucherPaymentsResponse,
  visitVoucherPaymentsSchema,
  type VouchersCsvQuery,
  vouchersCsvQuerySchema,
} from './vouchers.schemas';
import { limitStaffVoucherChecks } from './public-vouchers.controller';
import { voucherLocationGuard } from './voucher-location.guard';
import { VouchersService } from './vouchers.service';

const uuid = (what: string) => new ParseUUIDPipe({ exceptionFactory: () => notFound(what) });

/** Task 490: "Bony podarunkowe" — gift vouchers sold at the salon's till. */
@ApiTags('gift-vouchers')
@ApiBearerAuth()
@Controller('organizations/:orgId/locations/:locationId/gift-vouchers')
@UseGuards(MembershipGuard)
export class VouchersController {
  constructor(
    private readonly vouchers: VouchersService,
    private readonly limiter: RateLimiterService,
  ) {}

  @Get()
  @RequireRoles('owner', 'manager')
  @ApiOperation({
    summary: 'The salon’s gift vouchers, newest first',
    description: 'Task 490. Owners and managers. With what is left on the ones still to be used.',
  })
  @ApiZodResponse(giftVoucherListSchema)
  list(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
  ): Promise<GiftVoucherListResponse> {
    return this.vouchers.list(m, locationId);
  }

  @Post()
  @UseGuards(voucherLocationGuard)
  @Idempotent()
  @RequireGrant('sellVouchers')
  @ApiOperation({
    summary: '"Nowy bon": a gift voucher sold at the salon’s till',
    description:
      'Task 490. Owners, managers and staff with the right "sellVouchers". The code (8 letters and digits) is made by the server. A last day before today → 400 VOUCHER_DATE_PAST.',
  })
  @ApiZodBody(createGiftVoucherSchema)
  @ApiZodResponse(giftVoucherSchema, HttpStatus.CREATED)
  create(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Body(new ZodValidationPipe(createGiftVoucherSchema)) body: CreateGiftVoucherInput,
  ): Promise<GiftVoucherResponse> {
    return this.vouchers.create(m, auth.userId, locationId, body);
  }

  @Get('export.csv')
  @RequireRoles('owner', 'manager')
  @ApiOperation({
    summary: '"CSV bonów": every gift voucher of the salon, for the accountant',
    description:
      'Task 494. Owners and managers. One line per voucher, oldest first — code, sold on, sold by, for whom, amount, used, left, valid until, status, note. Same file format as visits-csv.',
  })
  @ApiQuery({ name: 'locale', required: false, enum: CSV_LOCALES })
  @ApiProduces('text/csv')
  @ApiOkResponse({ description: 'The CSV file', schema: { type: 'string' } })
  async csv(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Query(new ZodValidationPipe(vouchersCsvQuerySchema)) query: VouchersCsvQuery,
    @Res() res: Response,
  ): Promise<void> {
    const { csv, fileName } = await this.vouchers.csv(m, locationId, query.locale);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(csv);
  }

  @Get('uses.csv')
  @RequireRoles('owner', 'manager')
  @ApiOperation({
    summary: '"CSV płatności bonami": every payment with the salon’s gift vouchers',
    description:
      'Task 533. Owners and managers. One line per payment, oldest first — date, time, voucher code, for whom, amount, paid for, taken by, the day it was undone (empty if not); task 543: the visit it paid for (date and time) and its specialist, empty for a payment at the till. Same file format as visits-csv.',
  })
  @ApiQuery({ name: 'locale', required: false, enum: CSV_LOCALES })
  @ApiProduces('text/csv')
  @ApiOkResponse({ description: 'The CSV file', schema: { type: 'string' } })
  async usesCsv(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Query(new ZodValidationPipe(vouchersCsvQuerySchema)) query: VouchersCsvQuery,
    @Res() res: Response,
  ): Promise<void> {
    const { csv, fileName } = await this.vouchers.usesCsv(m, locationId, query.locale);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(csv);
  }

  @Get('code/:code')
  @ApiOperation({
    summary: '"Sprawdź bon": a voucher by the code the client shows, with its payments',
    description:
      'Task 490. Everyone in the salon. Letter case, spaces and dashes do not matter. Unknown code → 404. At most 20 checks an hour for a person, together with the checks while settling a visit (429 RATE_LIMITED).',
  })
  @ApiZodResponse(giftVoucherDetailsSchema)
  byCode(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Param('code', new ZodValidationPipe(giftVoucherCodeSchema)) code: string,
  ): Promise<GiftVoucherDetailsResponse> {
    limitStaffVoucherChecks(this.limiter, auth.userId);
    return this.vouchers.findByCode(m, locationId, code);
  }

  @Get(':voucherId')
  @ApiOperation({ summary: 'A gift voucher with its payments (everyone in the salon)' })
  @ApiZodResponse(giftVoucherDetailsSchema)
  get(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Param('voucherId', uuid('Gift voucher')) voucherId: string,
  ): Promise<GiftVoucherDetailsResponse> {
    return this.vouchers.get(m, locationId, voucherId);
  }

  @Post(':voucherId/redeem')
  @UseGuards(voucherLocationGuard)
  @Idempotent()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '"Zapłać bonem": take a payment from what is left',
    description:
      'Task 490. Everyone in the salon. In one step, so two payments at the same moment never use more than is left. Cancelled → 409 VOUCHER_CANCELLED; past its last day → 409 VOUCHER_EXPIRED; more than is left → 409 VOUCHER_BALANCE. Task 540: with `appointmentId` the payment belongs to that visit (one the member may see, else 404) and takes at most what is left to pay for it with its products (`uses` says how much); nothing left → 409 VISIT_COVERED.',
  })
  @ApiZodBody(redeemGiftVoucherSchema)
  @ApiZodResponse(giftVoucherDetailsSchema)
  redeem(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Param('voucherId', uuid('Gift voucher')) voucherId: string,
    @Body(new ZodValidationPipe(redeemGiftVoucherSchema)) body: RedeemGiftVoucherInput,
  ): Promise<GiftVoucherDetailsResponse> {
    return this.vouchers.redeem(m, auth.userId, locationId, voucherId, body);
  }

  @Post(':voucherId/cash-out')
  @UseGuards(voucherLocationGuard)
  @RequireRoles('owner', 'manager')
  @Idempotent()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'USA: give the small rest of a voucher to the client in cash',
    description:
      'Owners and managers. Always the whole rest (`cashOutGrosze` of the voucher), which then is used up; the cash leaves the till of today. Another balance than `amountGrosze` → 409 VOUCHER_BALANCE_CHANGED; not a small rest, or not a salon in the USA → 409 VOUCHER_CASH_OUT_LIMIT; cancelled → 409 VOUCHER_CANCELLED. A mistake is undone like a payment: the rest goes back to the voucher and the cash to the till.',
  })
  @ApiZodBody(cashOutGiftVoucherSchema)
  @ApiZodResponse(giftVoucherDetailsSchema)
  cashOut(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Param('voucherId', uuid('Gift voucher')) voucherId: string,
    @Body(new ZodValidationPipe(cashOutGiftVoucherSchema)) body: CashOutGiftVoucherInput,
  ): Promise<GiftVoucherDetailsResponse> {
    return this.vouchers.cashOut(m, auth.userId, locationId, voucherId, body);
  }

  @Post(':voucherId/uses/:useId/undo')
  @RequireRoles('owner', 'manager')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '"Cofnij płatność": undo a payment with the voucher noted by mistake',
    description:
      'Task 530. Owners and managers. What the payment took goes back to the voucher; the payment stays in the list, marked as undone. Undoing it again changes nothing. A cancelled voucher → 409 VOUCHER_CANCELLED.',
  })
  @ApiZodResponse(giftVoucherDetailsSchema)
  undoUse(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Param('voucherId', uuid('Gift voucher')) voucherId: string,
    @Param('useId', uuid('Gift voucher payment')) useId: string,
  ): Promise<GiftVoucherDetailsResponse> {
    return this.vouchers.undoUse(m, auth.userId, locationId, voucherId, useId);
  }

  @Patch(':voucherId')
  @RequireRoles('owner', 'manager')
  @ApiOperation({
    summary: '"Zmień bon": the last day, who it is for, the note',
    description:
      'Task 498. Owners and managers. Not the amount. A field left out stays; null clears it. A last day before today → 400 VOUCHER_DATE_PAST; a cancelled voucher → 409 VOUCHER_CANCELLED.',
  })
  @ApiZodBody(updateGiftVoucherSchema)
  @ApiZodResponse(giftVoucherSchema)
  update(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Param('voucherId', uuid('Gift voucher')) voucherId: string,
    @Body(new ZodValidationPipe(updateGiftVoucherSchema)) body: UpdateGiftVoucherInput,
  ): Promise<GiftVoucherResponse> {
    return this.vouchers.update(m, locationId, voucherId, body);
  }

  @Post(':voucherId/cancel')
  @RequireRoles('owner', 'manager')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Cancel a gift voucher (sold by mistake, money returned)',
    description: 'Task 490. Owners and managers. It cannot be used afterwards; its payments stay.',
  })
  @ApiZodResponse(giftVoucherSchema)
  cancel(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Param('voucherId', uuid('Gift voucher')) voucherId: string,
  ): Promise<GiftVoucherResponse> {
    return this.vouchers.cancel(m, locationId, voucherId, auth.userId);
  }
}

/** Task 540: "Zapłacono bonem" in the card of a visit. */
@ApiTags('gift-vouchers')
@ApiBearerAuth()
@Controller('organizations/:orgId/locations/:locationId/appointments/:appointmentId')
@UseGuards(MembershipGuard)
export class VisitVouchersController {
  constructor(
    private readonly vouchers: VouchersService,
    private readonly limiter: RateLimiterService,
  ) {}

  @Get('gift-voucher-balance/:code')
  @ApiOperation({
    summary: 'What is left on the voucher typed while settling the visit',
    description:
      'Whoever may settle this visit: a specialist their own (another’s → 403 or 404). Only the balance, the last day and the status. Unknown code, also one of another salon → 404. At most 20 checks an hour (429 RATE_LIMITED).',
  })
  @ApiZodResponse(visitVoucherBalanceSchema)
  balance(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Param('appointmentId', uuid('Appointment')) appointmentId: string,
    @Param('code', new ZodValidationPipe(giftVoucherCodeSchema)) code: string,
  ): Promise<VisitVoucherBalanceResponse> {
    limitStaffVoucherChecks(this.limiter, auth.userId);
    return this.vouchers.visitBalance(m, auth.userId, locationId, appointmentId, code);
  }

  @Get('gift-voucher-payments')
  @ApiOperation({
    summary: 'Payments with gift vouchers for the visit (whoever sees the visit)',
    description:
      'Task 540. Oldest first, undone ones included (marked); the total leaves them out. A payment belongs to a visit when "Zapłać bonem" was given its appointmentId.',
  })
  @ApiZodResponse(visitVoucherPaymentsSchema)
  visitPayments(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Param('appointmentId', uuid('Appointment')) appointmentId: string,
  ): Promise<VisitVoucherPaymentsResponse> {
    return this.vouchers.visitPayments(m, auth.userId, locationId, appointmentId);
  }
}
