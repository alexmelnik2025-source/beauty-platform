import {
  Patch,
  ParseUUIDPipe,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiExcludeEndpoint, ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import { Idempotent } from '../common/idempotency.interceptor';
import { ApiZodBody, ApiZodResponse } from '../common/openapi';
import type { AppRequest } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import {
  ticketMedia,
  pickupEdit,
  type PickupEdit,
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
  list(@Req() req: AppRequest, @CurrentClient() client: ClientAuth) {
    return this.shipping.mine(client.personId, client.email, req.header('accept') === ticketMedia);
  }
  // Private mobile ticket operation. The shared SDK currently only describes checkout.
  @ApiExcludeEndpoint()
  @Patch('shop/pickups/:orderId')
  editPickup(
    @Param('orderId', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(pickupEdit)) body: PickupEdit,
    @CurrentClient() client: ClientAuth,
  ) {
    return this.shipping.editPickup(id, body, client);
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
      req.header('accept') === ticketMedia,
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
