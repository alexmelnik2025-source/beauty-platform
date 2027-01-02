import { OrganizationsModule } from '../organizations/organizations.module';
import { PlatformAccessController, SalonAccessController } from './platform-access.controller';
import { CosmeticsReviewController } from './cosmetics.controller';
import { LocationReviewController } from './location-review.controller';
import { Module } from '@nestjs/common';
import { BookingModule } from '../booking/booking.module';
import { AdminOutboxController } from './admin.controller';
import { PlatformAdminGuard } from './platform-admin.guard';
import { SellerReviewController } from './seller-review.controller';

@Module({
  imports: [BookingModule, OrganizationsModule],
  controllers: [
    PlatformAccessController,
    SalonAccessController,
    CosmeticsReviewController,
    AdminOutboxController,
    LocationReviewController,
    SellerReviewController,
  ],
  providers: [PlatformAdminGuard],
})
export class AdminModule {}
