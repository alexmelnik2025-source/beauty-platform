import {
  Body,
  type CanActivate,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  UseGuards,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { CurrentAuth } from '../auth/decorators';
import { notFound } from '../common/app-exception';
import { Idempotent } from '../common/idempotency.interceptor';
import type { AppRequest, AuthContext, MembershipContext } from '../common/request-context';
import { LocationAccessService } from '../organizations/location-access.service';
import {
  CurrentMembership,
  MembershipGuard,
  RequireSection,
} from '../organizations/membership.guard';
import { PrismaService } from '../prisma/prisma.service';
import { changeShopStock, shopStock } from './shop-stock';

// Replays return before the controller runs. Check today's branch assignment first.
const stockLocationGuard: CanActivate = {
  canActivate(context) {
    const { membership, params } = context.switchToHttp().getRequest<AppRequest>();
    const locationId = params.locationId;
    if (
      !membership ||
      typeof locationId !== 'string' ||
      (membership.role !== 'owner' && !membership.locationIds.includes(locationId.toLowerCase()))
    )
      throw notFound('Location');
    return true;
  },
};

// Private shop management, separate from the public catalogue and checkout.
@ApiExcludeController()
@Controller('organizations/:orgId/locations/:locationId/shop/stock/products/:productId')
@UseGuards(MembershipGuard)
@RequireSection('manageShop')
export class ShopStockController {
  constructor(
    private readonly db: PrismaService,
    private readonly access: LocationAccessService,
  ) {}

  @Get()
  async read(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', ParseUUIDPipe) locationId: string,
    @Param('productId', ParseUUIDPipe) productId: string,
  ) {
    await this.access.writable(m, locationId, 'manageShop');
    return this.db.$transaction((tx) => shopStock(tx, locationId, productId), {
      isolationLevel: 'RepeatableRead',
    });
  }

  @Patch()
  @UseGuards(stockLocationGuard)
  @Idempotent()
  async update(
    @CurrentMembership() m: MembershipContext,
    @CurrentAuth() auth: AuthContext,
    @Param('locationId', ParseUUIDPipe) locationId: string,
    @Param('productId', ParseUUIDPipe) productId: string,
    @Body() input: unknown,
  ) {
    await this.access.writable(m, locationId, 'manageShop');
    return this.db.$transaction(async (tx) => {
      await changeShopStock(tx, locationId, productId, input, {
        organizationId: m.organizationId,
        actorUserId: auth.userId,
      });
      return shopStock(tx, locationId, productId);
    });
  }
}
