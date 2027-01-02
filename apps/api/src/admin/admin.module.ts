import { CosmeticsReviewController } from './cosmetics.controller';
import { LocationReviewController } from './location-review.controller';
import { Module } from '@nestjs/common';
import { BookingModule } from '../booking/booking.module';
import { AdminBookingFunnelController } from './booking-funnel.controller';
import { AdminOutboxController } from './admin.controller';
import { PlatformAdminGuard } from './platform-admin.guard';
import { SellerReviewController } from './seller-review.controller';

@Module({
  imports: [BookingModule],
  controllers: [
    CosmeticsReviewController,
    AdminOutboxController,
    AdminBookingFunnelController,
    LocationReviewController,
    SellerReviewController,
  ],
  providers: [PlatformAdminGuard],
})
export class AdminModule {}
