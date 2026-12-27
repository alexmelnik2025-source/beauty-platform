import {
  Body,
  Controller,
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
import { Idempotent } from '../common/idempotency.interceptor';
import { ApiZodBody, ApiZodResponse } from '../common/openapi';
import { RateLimiterService } from '../common/rate-limiter.service';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import {
  clientVoucherOrderSchema,
  createVoucherOrderSchema,
  voucherSalonListSchema,
  type ClientVoucherOrderResponse,
  type CreateVoucherOrderInput,
  type VoucherSalonListResponse,
} from '../vouchers/voucher-orders.schemas';
import { VoucherOrdersService } from '../vouchers/voucher-orders.service';
import { ClientGuard, CurrentClient } from './client-auth';
import type { ClientAuth } from './client.service';

const HOUR = 60 * 60 * 1000;
const orderId = new ParseUUIDPipe({ exceptionFactory: () => notFound('Gift voucher order') });

/** Owner 27.12.2026: order a gift voucher in the app, pay for it at the salon. */
@ApiTags('client app')
@Public()
@UseGuards(ClientGuard)
@ApiBearerAuth()
@Controller('client')
export class ClientVoucherOrdersController {
  constructor(
    private readonly orders: VoucherOrdersService,
    private readonly limiter: RateLimiterService,
  ) {}

  @Get('gift-voucher-salons')
  @ApiOperation({ summary: 'Salons I know (visited or favourite) that sell gift vouchers' })
  @ApiZodResponse(voucherSalonListSchema)
  salons(@CurrentClient() client: ClientAuth): Promise<VoucherSalonListResponse> {
    return this.orders.salons(client);
  }

  @Post('gift-voucher-orders')
  @Idempotent()
  @ApiOperation({
    summary: 'Order a gift voucher to pay for at the salon',
    description:
      'The voucher and its code are made when the salon takes the money; unpaid orders are kept 14 days and are in GET client/gift-vouchers. Salon that does not sell in the app → 404; amount not offered → 400 VOUCHER_AMOUNT; no salon knows my name → 400 VOUCHER_NAME_REQUIRED (send buyerName); a fourth unpaid order in the salon → 409 VOUCHER_ORDERS_LIMIT. At most 10 an hour (429 RATE_LIMITED).',
  })
  @ApiZodBody(createVoucherOrderSchema)
  @ApiZodResponse(clientVoucherOrderSchema, HttpStatus.CREATED)
  create(
    @CurrentClient() client: ClientAuth,
    @Body(new ZodValidationPipe(createVoucherOrderSchema)) body: CreateVoucherOrderInput,
  ): Promise<ClientVoucherOrderResponse> {
    this.limiter.hit(`voucher-order:${client.personId}`, 10, HOUR);
    return this.orders.create(client, body);
  }

  @Post('gift-voucher-orders/:orderId/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Cancel my unpaid order',
    description: 'Again: nothing changes. Already paid → 409 VOUCHER_ORDER_PAID.',
  })
  @ApiZodResponse(clientVoucherOrderSchema)
  cancel(
    @CurrentClient() client: ClientAuth,
    @Param('orderId', orderId) id: string,
  ): Promise<ClientVoucherOrderResponse> {
    return this.orders.cancel(client, id);
  }
}
