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
import { Idempotent } from '../common/idempotency.interceptor';
import { ApiZodBody, ApiZodResponse } from '../common/openapi';
import type { AuthContext, MembershipContext } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import {
  CurrentMembership,
  MembershipGuard,
  RequireGrant,
  RequireRoles,
} from '../organizations/membership.guard';
import {
  payVoucherOrderSchema,
  updateVoucherSettingsSchema,
  voucherOrderListSchema,
  voucherOrderSchema,
  voucherSettingsSchema,
  type PayVoucherOrderInput,
  type UpdateVoucherSettingsInput,
  type VoucherOrderListResponse,
  type VoucherOrderResponse,
  type VoucherSettingsResponse,
} from './voucher-orders.schemas';
import { VoucherOrdersService } from './voucher-orders.service';
import { voucherLocationGuard } from './voucher-location.guard';

const uuid = (what: string) => new ParseUUIDPipe({ exceptionFactory: () => notFound(what) });

/** Gift vouchers ordered in the client app: the salon's side (owner 27.12.2026). */
@ApiTags('gift-vouchers')
@ApiBearerAuth()
@Controller('organizations/:orgId/locations/:locationId')
@UseGuards(MembershipGuard)
export class VoucherOrdersController {
  constructor(private readonly orders: VoucherOrdersService) {}

  @Get('gift-voucher-settings')
  @RequireRoles('owner', 'manager')
  @ApiOperation({ summary: '"Sell in the app": the switch and the amounts clients are offered' })
  @ApiZodResponse(voucherSettingsSchema)
  settings(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
  ): Promise<VoucherSettingsResponse> {
    return this.orders.settings(m, locationId);
  }

  @Put('gift-voucher-settings')
  @RequireRoles('owner')
  @ApiOperation({
    summary: 'Change "Sell in the app" (owner)',
    description:
      'Switching it off only stops new orders; the ones already waiting can still be paid. Amounts are whole units of the currency; a button may be outside the limits of a typed amount.',
  })
  @ApiZodBody(updateVoucherSettingsSchema)
  @ApiZodResponse(voucherSettingsSchema)
  saveSettings(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Body(new ZodValidationPipe(updateVoucherSettingsSchema)) body: UpdateVoucherSettingsInput,
  ): Promise<VoucherSettingsResponse> {
    return this.orders.saveSettings(m, locationId, body);
  }

  @Get('gift-voucher-orders')
  @RequireGrant('sellVouchers')
  @ApiOperation({
    summary: 'Gift vouchers ordered in the app that wait for payment',
    description:
      'Owners, managers and staff with the right "sellVouchers". No code: the voucher does not exist until it is paid for.',
  })
  @ApiZodResponse(voucherOrderListSchema)
  list(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
  ): Promise<VoucherOrderListResponse> {
    return this.orders.waiting(m, locationId);
  }

  @Post('gift-voucher-orders/:orderId/pay')
  @UseGuards(voucherLocationGuard)
  @Idempotent()
  @RequireGrant('sellVouchers')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'The client paid for the ordered voucher',
    description:
      'Makes the voucher (a usual sale at the till, in the day of the payment) and puts it into the buyer’s account; they get a push. Once: a second payment → 409 VOUCHER_ORDER_PAID, cancelled by the client → 409 VOUCHER_ORDER_CANCELLED, not paid in 14 days → 409 VOUCHER_ORDER_EXPIRED.',
  })
  @ApiZodBody(payVoucherOrderSchema)
  @ApiZodResponse(voucherOrderSchema)
  pay(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Param('orderId', uuid('Gift voucher order')) orderId: string,
    @Body(new ZodValidationPipe(payVoucherOrderSchema)) body: PayVoucherOrderInput,
  ): Promise<VoucherOrderResponse> {
    return this.orders.pay(m, auth.userId, locationId, orderId, body);
  }
}
