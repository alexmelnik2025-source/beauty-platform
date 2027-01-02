import { Module } from '@nestjs/common';
import { OrganizationsModule } from '../organizations/organizations.module';
import { ReportsModule } from '../reports/reports.module';
import { DailyReportController } from './daily-report.controller';
import { DailyReports } from './daily-report.service';
import { MonthlyReports } from './monthly';
import { MyAnalysisController } from './my-analysis.controller';
import { MyAnalysisService } from './my-analysis.service';
import { StatementController } from './statement.controller';
import { TillCheckController } from './till-check.controller';
import { TillCheckService } from './till-check.service';
import { NoShowOfferController } from './no-show-offer.controller';
import { NoShowOfferService } from './no-show-offer.service';
import { StaffAlertsController } from './staff-alerts.controller';
import { StaffAlertsJobs } from './staff-alerts.jobs';
import { StaffAlertsService } from './staff-alerts.service';

/** Automation (owner 08.12.2026): what the app tells the people of the salon by itself. */
@Module({
  imports: [OrganizationsModule, ReportsModule],
  controllers: [
    DailyReportController,
    StaffAlertsController,
    NoShowOfferController,
    StatementController,
    MyAnalysisController,
    TillCheckController,
  ],
  providers: [
    DailyReports,
    StaffAlertsService,
    StaffAlertsJobs,
    NoShowOfferService,
    MonthlyReports,
    MyAnalysisService,
    TillCheckService,
  ],
  exports: [StaffAlertsJobs],
})
export class StaffAlertsModule {}
