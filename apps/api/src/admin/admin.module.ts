import { CosmeticsReviewController } from './cosmetics.controller';
import { LocationReviewController } from './location-review.controller';
import { Module } from '@nestjs/common';
import { BookingModule } from '../booking/booking.module';
import { AdminBookingFunnelController } from './booking-funnel.controller';
import { AdminOutboxController } from './admin.controller';
import { PanelAccessController } from './panel-access.controller';
import { PanelAccessService } from './panel-access.service';
import { PlatformAdminGuard } from './platform-admin.guard';
import { SellerReviewController } from './seller-review.controller';

@Module({
  imports: [BookingModule],
  controllers: [
    CosmeticsReviewController,
    AdminOutboxController,
    PanelAccessController,
    AdminBookingFunnelController,
    LocationReviewController,
    SellerReviewController,
  ],
  providers: [PlatformAdminGuard, PanelAccessService],
})
export class AdminModule {}
