import { CosmeticsReviewController } from './cosmetics.controller';
import { LocationReviewController } from './location-review.controller';
import { Module } from '@nestjs/common';
import { BookingModule } from '../booking/booking.module';
import { AdminOutboxController } from './admin.controller';
import { PanelController } from './panel.controller';
import { PlatformAdminGuard } from './platform-admin.guard';
import { SellerReviewController } from './seller-review.controller';

@Module({
  imports: [BookingModule],
  controllers: [
    CosmeticsReviewController,
    AdminOutboxController,
    PanelController,
    LocationReviewController,
    SellerReviewController,
  ],
  providers: [PlatformAdminGuard],
})
export class AdminModule {}
