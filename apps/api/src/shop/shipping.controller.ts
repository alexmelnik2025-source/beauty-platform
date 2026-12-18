import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentAuth, Public } from '../auth/decorators';
import { Idempotent } from '../common/idempotency.interceptor';
import { ApiZodBody, ApiZodResponse } from '../common/openapi';
import { RateLimiterService } from '../common/rate-limiter.service';
import type { AppRequest, AuthContext, MembershipContext } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import {
  CurrentMembership,
  MembershipGuard,
  RequireSection,
} from '../organizations/membership.guard';
import {
  orderCodeInput,
  guestPickupInput,
  pickupSchedule,
  type GuestPickupInput,
  guestShippingInput,
  shippingAction,
  shippingOrder,
  shippingOrders,
  orderCodeSent,
  type CodeInput,
  type GuestShippingInput,
  type ShippingAction,
} from './shipping.schemas';
import { ShippingService } from './shipping.service';

@ApiTags('public')
@Public()
@Controller('public')
export class PublicShippingController {
  constructor(
    private readonly shipping: ShippingService,
    private readonly limiter: RateLimiterService,
  ) {}
  @Post('locations/:slug/shop/orders/code')
  @HttpCode(202)
  @ApiZodBody(orderCodeInput)
  @ApiZodResponse(orderCodeSent, 202)
  code(
    @Req() req: AppRequest,
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(orderCodeInput)) body: CodeInput,
  ) {
    return this.shipping.requestCode(slug, body, req.ip ?? 'unknown');
  }
  @Get('locations/:slug/shop/pickups')
  @ApiZodResponse(pickupSchedule)
  times(@Req() req: AppRequest, @Param('slug') slug: string) {
    this.limiter.hit('pickup-times:' + req.ip, 60, 60_000);
    return this.shipping.times(slug);
  }
  @Post('locations/:slug/shop/pickups')
  @Idempotent()
  @ApiZodBody(guestPickupInput)
  @ApiZodResponse(shippingOrder, 201)
  pickup(
    @Req() req: AppRequest,
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(guestPickupInput)) body: GuestPickupInput,
  ) {
    return this.shipping.create(
      slug,
      body,
      { code: body.code, email: body.email },
      req.ip ?? 'unknown',
    );
  }
  @Post('locations/:slug/shop/orders')
  @Idempotent()
  @ApiZodBody(guestShippingInput)
  @ApiZodResponse(shippingOrder, 201)
  create(
    @Req() req: AppRequest,
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(guestShippingInput)) body: GuestShippingInput,
  ) {
    return this.shipping.create(
      slug,
      body,
      { code: body.code, email: body.email },
      req.ip ?? 'unknown',
    );
  }
  @Get('shop/orders/:token')
  @ApiZodResponse(shippingOrder)
  status(@Req() req: AppRequest, @Param('token') token: string) {
    this.limiter.hit('shipping-status:' + req.ip, 60, 600000);
    return this.shipping.status(token);
  }
}

@ApiTags('shop')
@ApiBearerAuth()
@UseGuards(MembershipGuard)
@RequireSection('manageShop')
@Controller('organizations/:orgId/locations/:locationId/shop/orders')
export class SalonShippingController {
  constructor(private readonly shipping: ShippingService) {}
  @Get()
  @ApiZodResponse(shippingOrders)
  list(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', ParseUUIDPipe) locationId: string,
  ) {
    return this.shipping.list(m, locationId);
  }
  @Post(':orderId/status')
  @HttpCode(200)
  @ApiZodBody(shippingAction)
  @ApiZodResponse(shippingOrder)
  change(
    @CurrentMembership() m: MembershipContext,
    @CurrentAuth() auth: AuthContext,
    @Param('locationId', ParseUUIDPipe) locationId: string,
    @Param('orderId', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(shippingAction)) body: ShippingAction,
  ) {
    return this.shipping.change(m, auth.userId, locationId, id, body);
  }
}
