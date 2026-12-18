import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import { Idempotent } from '../common/idempotency.interceptor';
import { ApiZodBody, ApiZodResponse } from '../common/openapi';
import type { AppRequest } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import {
  shippingOrders,
  pickupInput,
  type PickupInput,
  shippingInput,
  shippingOrder,
  type ShippingInput,
} from '../shop/shipping.schemas';
import { ShippingService } from '../shop/shipping.service';
import { CurrentClient, ClientGuard } from './client-auth';
import type { ClientAuth } from './client.service';

@ApiTags('client app')
@Public()
@ApiBearerAuth()
@UseGuards(ClientGuard)
@Controller('client')
export class ClientShippingController {
  constructor(private readonly shipping: ShippingService) {}
  @Get('shop/orders')
  @ApiZodResponse(shippingOrders)
  list(@CurrentClient() client: ClientAuth) {
    return this.shipping.mine(client.personId, client.email);
  }
  @Post('locations/:slug/shop/pickups')
  @Idempotent()
  @ApiZodBody(pickupInput)
  @ApiZodResponse(shippingOrder, 201)
  pickup(
    @CurrentClient() client: ClientAuth,
    @Req() req: AppRequest,
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(pickupInput)) body: PickupInput,
  ) {
    return this.shipping.create(
      slug,
      body,
      { email: client.email, personId: client.personId },
      req.ip ?? 'unknown',
    );
  }
  @Post('locations/:slug/shop/orders')
  @Idempotent()
  @ApiZodBody(shippingInput)
  @ApiZodResponse(shippingOrder, 201)
  create(
    @CurrentClient() client: ClientAuth,
    @Req() req: AppRequest,
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(shippingInput)) body: ShippingInput,
  ) {
    return this.shipping.create(
      slug,
      body,
      { email: client.email, personId: client.personId },
      req.ip ?? 'unknown',
    );
  }
}
