import { Module } from '@nestjs/common';
import { AdminModule } from './admin/admin.module';
import { AuditLogModule } from './audit-log/audit-log.module';
import { AuthModule } from './auth/auth.module';
import { BookingModule } from './booking/booking.module';
import { CancellationGuardModule } from './cancellation-guard/cancellation-guard.module';
import { ClientModule } from './client/client.module';
import { ClientPushModule } from './client-push/client-push.module';
import { CommonModule } from './common/common.module';
import { ConfigModule } from './config/config.module';
import { HealthModule } from './health/health.module';
import { LoyaltyModule } from './loyalty/loyalty.module';
import { MailModule } from './mail/mail.module';
import { SmsModule } from './sms/sms.module';
import { OrganizationsModule } from './organizations/organizations.module';
import { PrismaModule } from './prisma/prisma.module';
import { PushModule } from './push/push.module';
import { ReportsModule } from './reports/reports.module';
import { ComplaintsModule } from './complaints/complaints.module';
import { ReviewsModule } from './reviews/reviews.module';
import { SchedulingModule } from './scheduling/scheduling.module';
import { StaffAlertsModule } from './staff-alerts/staff-alerts.module';
import { ShopModule } from './shop/shop.module';
import { VisitSummaryModule } from './visit-summary/visit-summary.module';
import { VouchersModule } from './vouchers/vouchers.module';
import { WaitlistModule } from './waitlist/waitlist.module';

@Module({
  imports: [
    ConfigModule,
    PrismaModule,
    CommonModule,
    MailModule,
    SmsModule,
    AuthModule,
    OrganizationsModule,
    SchedulingModule,
    BookingModule,
    LoyaltyModule,
    ClientModule,
    ClientPushModule,
    PushModule,
    ReportsModule,
    ReviewsModule,
    ComplaintsModule,
    HealthModule,
    WaitlistModule,
    AdminModule,
    AuditLogModule,
    CancellationGuardModule,
    VouchersModule,
    ShopModule,
    VisitSummaryModule,
    StaffAlertsModule,
  ],
})
export class AppModule {}
