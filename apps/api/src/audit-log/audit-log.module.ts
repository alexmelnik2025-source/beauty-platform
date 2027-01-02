import { Module } from '@nestjs/common';
import { OrganizationsModule } from '../organizations/organizations.module';
import { AuditLogController } from './audit-log.controller';
import { AuditLogService } from './audit-log.service';
import { CustomerViewsService } from './customer-views.service';

/** Task 23: the owner's "Dziennik zmian". */
@Module({
  imports: [OrganizationsModule],
  controllers: [AuditLogController],
  providers: [AuditLogService, CustomerViewsService],
  exports: [CustomerViewsService],
})
export class AuditLogModule {}
