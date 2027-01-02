import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentAuth, Public } from '../auth/decorators';
import { ClientGuard, CurrentClient } from '../client/client-auth';
import type { ClientAuth } from '../client/client.service';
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
  orderReturn,
  orderReturns,
  photoSlot,
  returnAction,
  salonReturns,
  submitReturn,
  type ReturnAction,
  type SubmitReturn,
} from './order-returns.schemas';
import { buyerOrder, OrderReturnsService } from './order-returns.service';

const slotPipe = new ZodValidationPipe(photoSlot);
const imageTypes = ['image/jpeg', 'image/png', 'image/webp'];
const ImageResponse = () =>
  ApiResponse({
    status: 200,
    description: 'Private return photo',
    content: Object.fromEntries(
      imageTypes.map((type) => [type, { schema: { type: 'string', format: 'binary' } }]),
    ),
  });
function send(res: Response, photo: { contentType: string; data: Uint8Array }) {
  res.set({
    'Content-Type': photo.contentType,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'",
  });
  res.end(Buffer.from(photo.data));
}

@ApiTags('client app')
@Public()
@ApiBearerAuth()
@UseGuards(ClientGuard)
@Controller('client/shop/orders/:orderId')
export class ClientReturnsController {
  constructor(
    private readonly service: OrderReturnsService,
    private readonly limiter: RateLimiterService,
  ) {}
  @Get('returns')
  @ApiOperation({
    summary:
      'Courier order lines, remaining quantities, withdrawal deadline and requests. Guests sign in with their order email.',
  })
  @ApiZodResponse(orderReturns)
  get(@CurrentClient() client: ClientAuth, @Param('orderId', ParseUUIDPipe) id: string) {
    return this.service.mine(buyerOrder(id, client));
  }
  @Post('cancel')
  @HttpCode(200)
  @ApiZodResponse(orderReturns)
  cancel(@CurrentClient() client: ClientAuth, @Param('orderId', ParseUUIDPipe) id: string) {
    return this.service.cancel(buyerOrder(id, client));
  }
  @Post('returns')
  @ApiZodBody(submitReturn)
  @ApiZodResponse(orderReturn, 201)
  submit(
    @CurrentClient() client: ClientAuth,
    @Param('orderId', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(submitReturn)) body: SubmitReturn,
  ) {
    this.limiter.hit('order-return:' + client.personId, 30, 600000);
    return this.service.submit(buyerOrder(id, client), body);
  }
  @Put('returns/:returnId/photos/:slot')
  @HttpCode(204)
  @ApiConsumes(...imageTypes)
  @ApiBody({
    description: 'Photo up to 3 MB, slot 1–4, only while a non-withdrawal request is submitted',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiResponse({ status: 204, description: 'Photo stored' })
  upload(
    @CurrentClient() client: ClientAuth,
    @Param('orderId', ParseUUIDPipe) id: string,
    @Param('returnId', ParseUUIDPipe) returnId: string,
    @Param('slot', slotPipe) slot: number,
    @Req() req: AppRequest,
  ) {
    this.limiter.hit('return-photo:' + client.personId, 30, 600000);
    return this.service.upload(buyerOrder(id, client), returnId, slot, req);
  }
  @Get('returns/:returnId/photos/:slot')
  @ImageResponse()
  async photo(
    @CurrentClient() client: ClientAuth,
    @Param('orderId', ParseUUIDPipe) id: string,
    @Param('returnId', ParseUUIDPipe) returnId: string,
    @Param('slot', slotPipe) slot: number,
    @Res() res: Response,
  ) {
    send(res, await this.service.photo(buyerOrder(id, client), returnId, slot));
  }
}

@ApiTags('shop')
@ApiBearerAuth()
@UseGuards(MembershipGuard)
@RequireSection('manageShop')
@Controller('organizations/:orgId/locations/:locationId/shop')
export class SalonReturnsController {
  constructor(private readonly service: OrderReturnsService) {}
  @Get('returns')
  @ApiZodResponse(salonReturns)
  list(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', ParseUUIDPipe) locationId: string,
  ) {
    return this.service.list(m, locationId);
  }
  @Post('orders/:orderId/returns/:returnId/status')
  @HttpCode(200)
  @ApiZodBody(returnAction)
  @ApiZodResponse(orderReturn)
  change(
    @CurrentMembership() m: MembershipContext,
    @CurrentAuth() auth: AuthContext,
    @Param('locationId', ParseUUIDPipe) locationId: string,
    @Param('orderId', ParseUUIDPipe) id: string,
    @Param('returnId', ParseUUIDPipe) returnId: string,
    @Body(new ZodValidationPipe(returnAction)) body: ReturnAction,
  ) {
    return this.service.change(m, auth.userId, locationId, id, returnId, body);
  }
  @Get('orders/:orderId/returns/:returnId/photos/:slot')
  @ImageResponse()
  async photo(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', ParseUUIDPipe) locationId: string,
    @Param('orderId', ParseUUIDPipe) id: string,
    @Param('returnId', ParseUUIDPipe) returnId: string,
    @Param('slot', slotPipe) slot: number,
    @Res() res: Response,
  ) {
    send(res, await this.service.salonPhoto(m, locationId, id, returnId, slot));
  }
}
