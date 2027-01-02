import { SalonReturnsController } from './order-returns.controller';
import { OrderReturnsService } from './order-returns.service';
import { MasterPicksController } from './master-picks.controller';
import { ShopStockController } from './shop-stock.controller';
import { CosmeticsController } from './cosmetics.controller';
import { ProductFormService } from './product-form.service';
import { PublicShippingController, SalonShippingController } from './shipping.controller';
import { ShippingService } from './shipping.service';
import { ShippingMail } from './shipping-mail';
import { MarketOrdersService } from './market-orders';
import { Module } from '@nestjs/common';
import { BookingModule } from '../booking/booking.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { BaseApi } from './integrations/base-api';
import { BaseOrdersService } from './integrations/base-orders.service';
import { ShopFeedController } from './integrations/feed.controller';
import { ShopFeedService } from './integrations/feed.service';
import { BaseCountsController } from './integrations/base-counts.controller';
import { BaseCountsService } from './integrations/base-counts.service';
import { ShopIntegrationsController } from './integrations/integrations.controller';
import { ShopIntegrationsService } from './integrations/integrations.service';
import { SecretBox } from './integrations/secret-box';
import { ShopSyncScheduler } from './integrations/sync-scheduler';
import { PublicShopController } from './public-shop.controller';
import { ShopOrdersController, VisitReservationsController } from './reservations.controller';
import { ReservationsService } from './reservations.service';
import { SellersController } from './sellers.controller';
import { SellersService } from './sellers.service';
import { ShopCatalogController } from './shop.controller';
import { ShopService } from './shop.service';

/** Task Q3: the platform's shop — the product catalogue, the salons' offers, products put aside for a visit. */
@Module({
  imports: [OrganizationsModule, BookingModule],
  controllers: [
    MasterPicksController,
    PublicShippingController,
    SalonShippingController,
    SalonReturnsController,
    SellersController,
    CosmeticsController,
    ShopStockController,
    ShopCatalogController,
    PublicShopController,
    ShopIntegrationsController,
    BaseCountsController,
    ShopFeedController,
    VisitReservationsController,
    ShopOrdersController,
  ],
  providers: [
    ProductFormService,
    ShippingService,
    OrderReturnsService,
    ShippingMail,
    MarketOrdersService,
    SellersService,
    ShopService,
    ShopIntegrationsService,
    BaseCountsService,
    BaseApi,
    BaseOrdersService,
    SecretBox,
    ShopSyncScheduler,
    ShopFeedService,
    ReservationsService,
  ],
  exports: [
    OrderReturnsService,
    MarketOrdersService,
    ShippingService,
    ShopService,
    ReservationsService,
  ],
})
export class ShopModule {}
