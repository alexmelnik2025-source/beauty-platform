import { OrganizationsModule } from '../organizations/organizations.module';
import { PlatformAccessController, SalonAccessController } from './platform-access.controller';
import { CosmeticsReviewController } from './cosmetics.controller';
import { LocationReviewController } from './location-review.controller';
import { Module } from '@nestjs/common';
import { BookingModule } from '../booking/booking.module';
import { AdminBookingFunnelController } from './booking-funnel.controller';
import { AdminOutboxController } from './admin.controller';
import { PanelAccessController } from './panel-access.controller';
import { PanelAccessService } from './panel-access.service';
import { PanelController } from './panel.controller';
import { PlatformAdminGuard } from './platform-admin.guard';
import { SellerReviewController } from './seller-review.controller';

@Module({
  imports: [BookingModule, OrganizationsModule],
  controllers: [
    PlatformAccessController,
    SalonAccessController,
    CosmeticsReviewController,
    AdminOutboxController,
    PanelAccessController,
    AdminBookingFunnelController,
    PanelController,
    LocationReviewController,
    SellerReviewController,
  ],
  providers: [PlatformAdminGuard, PanelAccessService],
})
export class AdminModule {}
