import { Module } from '@nestjs/common';
import { CancellationGuardModule } from '../cancellation-guard/cancellation-guard.module';
import { BookingModule } from '../booking/booking.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { SchedulingModule } from '../scheduling/scheduling.module';
import { WaitlistController } from './waitlist.controller';
import { WaitlistSalonController } from './waitlist-salon.controller';
import { WaitlistRetentionService } from './waitlist-retention.service';
import { WaitlistService } from './waitlist.service';

/** Task 50: the waiting list (docs/README.md, "Lista oczekujących"). */
@Module({
  imports: [SchedulingModule, OrganizationsModule, BookingModule, CancellationGuardModule],
  controllers: [WaitlistController, WaitlistSalonController],
  providers: [WaitlistService, WaitlistRetentionService],
  exports: [WaitlistService],
})
export class WaitlistModule {}
