import { Module } from '@nestjs/common';
import { PlatformAdminGuard } from '../admin/platform-admin.guard';
import { OrganizationsModule } from '../organizations/organizations.module';
import {
  AdminReportsController,
  ContentDecisionController,
  SalonReportsController,
} from './complaints.controller';
import { ComplaintsService } from './complaints.service';

/** N23, N97: complaints about photos and reviews. */
@Module({
  imports: [OrganizationsModule],
  controllers: [SalonReportsController, ContentDecisionController, AdminReportsController],
  providers: [ComplaintsService, PlatformAdminGuard],
  exports: [ComplaintsService],
})
export class ComplaintsModule {}
