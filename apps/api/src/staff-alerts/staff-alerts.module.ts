import { Module } from '@nestjs/common';
import { OrganizationsModule } from '../organizations/organizations.module';
import { StaffAlertsController } from './staff-alerts.controller';
import { StaffAlertsJobs } from './staff-alerts.jobs';
import { StaffAlertsService } from './staff-alerts.service';

/** Automation (owner 08.12.2026): what the app tells the people of the salon by itself. */
@Module({
  imports: [OrganizationsModule],
  controllers: [StaffAlertsController],
  providers: [StaffAlertsService, StaffAlertsJobs],
  exports: [StaffAlertsJobs],
})
export class StaffAlertsModule {}
