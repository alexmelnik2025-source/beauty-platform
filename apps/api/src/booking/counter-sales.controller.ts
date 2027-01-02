import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentAuth } from '../auth/decorators';
import { notFound } from '../common/app-exception';
import { ApiZodBody, ApiZodResponse } from '../common/openapi';
import type { AuthContext, MembershipContext } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { CurrentMembership, MembershipGuard } from '../organizations/membership.guard';
import { giftVoucherCodeSchema, visitVoucherBalanceSchema } from '../vouchers/vouchers.schemas';
import {
  cancelledCounterSaleSchema,
  counterClientsSchema,
  counterProductsSchema,
  counterSaleInputSchema,
  counterSaleSchema,
  daySalesQuerySchema,
  daySalesSchema,
  type CounterSaleInput,
} from './counter-sales.schemas';
import { CounterSalesService } from './counter-sales.service';

const uuid = (what: string) => new ParseUUIDPipe({ exceptionFactory: () => notFound(what) });

/** "Sprzedaż": products sold over the counter, without a visit or an order. */
@ApiTags('products')
@ApiBearerAuth()
@Controller('organizations/:orgId/locations/:locationId')
@UseGuards(MembershipGuard)
export class CounterSalesController {
  constructor(private readonly sales: CounterSalesService) {}

  @Get('counter-sales/products')
  @ApiOperation({
    summary: 'The products that can be sold over the counter',
    description:
      'Everyone who works at the location. Never contains the purchase price, for any role.',
  })
  @ApiZodResponse(counterProductsSchema)
  products(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
  ) {
    return this.sales.list(m, auth.userId, locationId);
  }

  @Get('counter-sales/clients')
  @ApiOperation({
    summary: "The clients of today's visits, to say who buys",
    description: 'A specialist gets only their own visits. No contact details.',
  })
  @ApiZodResponse(counterClientsSchema)
  clients(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
  ) {
    return this.sales.clients(m, auth.userId, locationId);
  }

  @Get('counter-sales/gift-voucher-balance/:code')
  @ApiOperation({
    summary: 'Check a voucher for a counter sale',
    description:
      'Sellers at this location only. Unknown code → 404. Shares the staff limit of 20 checks per hour.',
  })
  @ApiZodResponse(visitVoucherBalanceSchema)
  balance(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Param('code', new ZodValidationPipe(giftVoucherCodeSchema)) code: string,
  ) {
    return this.sales.balance(m, auth.userId, locationId, code);
  }

  @Post('counter-sales')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({
    summary: 'Sell products over the counter',
    description:
      "Everyone who works at the location. The price comes from the server: another price or stock than on the screen → 409 PRICE_CHANGED or STOCK_CHANGED and nothing is written. Repeating the request with the same Idempotency-Key returns the first sale. Owners and managers choose who is credited; a specialist (saleStaffId → 403) earns commission only from the client of their own visit of today, otherwise it is the salon's sale. `paymentMethod: null` adds the products to the bill of a visit that is not paid yet. For voucher payment send voucherCode, the displayed voucherGrosze and restMethod only for a shortfall. Balance changes → 409 VOUCHER_BALANCE_CHANGED. Voucher attempts share the staff check limit.",
  })
  @ApiZodBody(counterSaleInputSchema)
  @ApiZodResponse(counterSaleSchema, HttpStatus.CREATED)
  sell(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Body(new ZodValidationPipe(counterSaleInputSchema)) body: CounterSaleInput,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.sales.sell(m, auth.userId, locationId, body, key);
  }

  @Post('counter-sales/:saleId/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Cancel a whole counter sale: the money goes and the pieces come back',
    description:
      'Owners and managers; a specialist only a sale they recorded (404 otherwise). Repeating it changes nothing. The till of that day counted after the sale → 409 DAY_CLOSED. Refunds the voucher portion unless cancelled (409 VOUCHER_CANCELLED).',
  })
  @ApiZodResponse(cancelledCounterSaleSchema)
  cancel(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Param('saleId', uuid('Sale')) saleId: string,
  ) {
    return this.sales.cancel(m, auth.userId, locationId, saleId);
  }

  @Get('day-sales')
  @ApiQuery({ name: 'date', example: '2026-12-25' })
  @ApiOperation({
    summary: 'Products sold on a day without a visit: over the counter and in orders handed over',
    description:
      'Owners and managers: the whole salon. A specialist: only the counter sales they recorded.',
  })
  @ApiZodResponse(daySalesSchema)
  day(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Query(new ZodValidationPipe(daySalesQuerySchema)) query: { date: string },
  ) {
    return this.sales.day(m, auth.userId, locationId, query.date);
  }
}
