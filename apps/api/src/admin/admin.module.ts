import { LocationReviewController } from './location-review.controller';
import { Module } from '@nestjs/common';
import { BookingModule } from '../booking/booking.module';
import { AdminOutboxController } from './admin.controller';
import { PlatformAdminGuard } from './platform-admin.guard';

@Module({
  imports: [BookingModule],
  controllers: [AdminOutboxController, LocationReviewController],
  providers: [PlatformAdminGuard],
})
export class AdminModule {}
