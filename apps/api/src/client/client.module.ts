import { AccountDeletionController } from './account-deletion.controller';
import { AccountDeletionService } from './account-deletion.service';
import { ClientCosmeticsController } from './client-cosmetics.controller';
import { ClientMarketingController } from './client-marketing.controller';
import { ClientReturnsController } from '../shop/order-returns.controller';
import { ClientBasketController } from './client-basket.controller';
import { ClientOrdersController } from './client-orders.controller';
import { MarketFavoritesController } from './market-favorites.controller';
import { ClientMarketController } from './client-market.controller';
import { ClientShippingController } from './client-shipping.controller';
import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { BookingModule } from '../booking/booking.module';
import { CancellationGuardModule } from '../cancellation-guard/cancellation-guard.module';
import { LoyaltyModule } from '../loyalty/loyalty.module';
import { SchedulingModule } from '../scheduling/scheduling.module';
import { ReviewsModule } from '../reviews/reviews.module';
import { ShopModule } from '../shop/shop.module';
import { VouchersModule } from '../vouchers/vouchers.module';
import { WaitlistModule } from '../waitlist/waitlist.module';
import { ClientGuard, DeletedClientInterceptor } from './client-auth';
import { ClientCalendarController } from './client-calendar.controller';
import { ClientFavoritesController } from './client-favorites.controller';
import { ClientFavoritesService } from './client-favorites.service';
import { FavoriteSpecialistsController } from './favorite-specialists.controller';
import { FavoriteSpecialistsService } from './favorite-specialists.service';
import { SearchAlertsController } from './search-alerts.controller';
import { SearchAlertsService } from './search-alerts.service';
import { ClientInvibController } from './client-invib.controller';
import { ClientReportsController } from './client-reports.controller';
import { ComplaintsModule } from '../complaints/complaints.module';
import { ClientReviewsController } from './client-reviews.controller';
import { ClientPushController } from './client-push.controller';
import { ClientShopController } from './client-shop.controller';
import { ClientWaitlistController } from './client-waitlist.controller';
import { ClientController } from './client.controller';
import { ClientExportService } from './client-export.service';
import { ClientLoyaltyService } from './client-loyalty.service';
import { ClientService } from './client.service';
import { ClientVouchersController } from './client-vouchers.controller';
import { ClientVoucherOrdersController } from './client-voucher-orders.controller';
import { ClientVouchersService } from './client-vouchers.service';

/** "My visits" — the client app across salons. */
@Module({
  imports: [
    BookingModule,
    ComplaintsModule,
    CancellationGuardModule,
    LoyaltyModule,
    WaitlistModule,
    ReviewsModule,
    SchedulingModule,
    ShopModule,
    VouchersModule,
  ],
  controllers: [
    AccountDeletionController,
    ClientBasketController,
    ClientOrdersController,
    ClientMarketController,
    ClientMarketingController,
    ClientCosmeticsController,
    MarketFavoritesController,
    ClientShippingController,
    ClientReturnsController,
    ClientController,
    ClientCalendarController,
    ClientFavoritesController,
    FavoriteSpecialistsController,
    SearchAlertsController,
    ClientInvibController,
    ClientReportsController,
    ClientWaitlistController,
    ClientReviewsController,
    ClientShopController,
    ClientPushController,
    ClientVouchersController,
    ClientVoucherOrdersController,
  ],
  providers: [
    AccountDeletionService,
    ClientService,
    ClientLoyaltyService,
    ClientExportService,
    ClientFavoritesService,
    FavoriteSpecialistsService,
    SearchAlertsService,
    ClientVouchersService,
    ClientGuard,
    { provide: APP_INTERCEPTOR, useClass: DeletedClientInterceptor },
  ],
})
export class ClientModule {}
