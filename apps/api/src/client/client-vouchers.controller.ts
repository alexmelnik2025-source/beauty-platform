import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import { ApiZodBody, ApiZodResponse } from '../common/openapi';
import { RateLimiterService } from '../common/rate-limiter.service';
import type { AppRequest } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { limitVoucherChecks } from '../vouchers/public-vouchers.controller';
import { ClientGuard, CurrentClient } from './client-auth';
import {
  addClientVoucherSchema,
  clientVoucherAddedSchema,
  clientVoucherListSchema,
  type AddClientVoucherInput,
  type ClientVoucherAddedResponse,
  type ClientVoucherListResponse,
} from './client-vouchers.responses';
import { ClientVouchersService } from './client-vouchers.service';
import type { ClientAuth } from './client.service';

const HOUR = 60 * 60 * 1000;

/** "Wallet" (owner 26.12.2026): the client's gift vouchers. */
@ApiTags('client app')
@Public()
@UseGuards(ClientGuard)
@ApiBearerAuth()
@Controller('client/gift-vouchers')
export class ClientVouchersController {
  constructor(
    private readonly vouchers: ClientVouchersService,
    private readonly limiter: RateLimiterService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'My gift vouchers in all salons',
    description:
      'Vouchers added by code and those that paid for one of my visits. Payments for other people show only the date and the amount. `orders` are the vouchers I ordered in the app and have not paid for yet: no code until then.',
  })
  @ApiZodResponse(clientVoucherListSchema)
  list(@CurrentClient() client: ClientAuth): Promise<ClientVoucherListResponse> {
    return this.vouchers.list(client);
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Add a gift voucher to my account by its code',
    description:
      'Adding my own voucher again changes nothing. 404 for an unknown code and, just the same, for a voucher in another account; only a voucher bought in the app as a gift moves from its buyer, once. The salon still takes the code from anyone. At most 10 tries an hour for an account; tries also count to the 20 checks an hour from one address of "Sprawdź bon" (429 RATE_LIMITED).',
  })
  @ApiZodBody(addClientVoucherSchema)
  @ApiZodResponse(clientVoucherAddedSchema)
  add(
    @Req() req: AppRequest,
    @CurrentClient() client: ClientAuth,
    @Body(new ZodValidationPipe(addClientVoucherSchema)) body: AddClientVoucherInput,
  ): Promise<ClientVoucherAddedResponse> {
    this.limiter.hit(`voucher-add:${client.personId}`, 10, HOUR);
    limitVoucherChecks(this.limiter, req.ip);
    return this.vouchers.add(client, body);
  }
}
