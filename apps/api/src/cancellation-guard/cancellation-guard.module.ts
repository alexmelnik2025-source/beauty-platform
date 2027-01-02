import { Module } from '@nestjs/common';
import { OrganizationsModule } from '../organizations/organizations.module';
import { BookingBansService } from './booking-bans.service';
import { CancellationGuardController } from './cancellation-guard.controller';
import { CancellationGuardService } from './cancellation-guard.service';

/** Task 161: "Ochrona przed odwołaniami". */
@Module({
  imports: [OrganizationsModule],
  controllers: [CancellationGuardController],
  providers: [BookingBansService, CancellationGuardService],
  exports: [BookingBansService, CancellationGuardService],
})
export class CancellationGuardModule {}
