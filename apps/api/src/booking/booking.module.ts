import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { CancellationGuardModule } from '../cancellation-guard/cancellation-guard.module';
import { IdempotencyInterceptor } from '../common/idempotency.interceptor';
import { LoyaltyModule } from '../loyalty/loyalty.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { SchedulingModule } from '../scheduling/scheduling.module';
import { AutoCompleteService } from './auto-complete.service';
import { AppointmentWriter } from './appointment-writer';
import {
  AppointmentsController,
  CustomersController,
  MyClientsController,
} from './appointments.controller';
import { AppointmentsService } from './appointments.service';
import { BookingFunnelController } from './booking-funnel.controller';
import { BookingFunnelService } from './booking-funnel.service';
import { CalendarController } from './calendar.controller';
import { CalendarService } from './calendar.service';
import { CounterSalesController } from './counter-sales.controller';
import { CounterSalesService } from './counter-sales.service';
import { CustomersExportService } from './customers-export';
import { CustomerPrivacyController } from './customer-privacy.controller';
import { CustomerPrivacyService } from './customer-privacy.service';
import { CustomerMergeService } from './customer-merge.service';
import { CustomersService } from './customers.service';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { OutboxService } from './outbox.service';
import { InternalUseController } from './internal-use.controller';
import { InternalUseService } from './internal-use.service';
import { StockOrdersController } from './stock-orders.controller';
import { StockOrdersService } from './stock-orders.service';
import { ProductsController } from './products.controller';
import { ProductsService } from './products.service';
import { PublicBookingController } from './public-booking.controller';
import { PublicBookingService } from './public-booking.service';
import { StaffLeavingController } from './staff-leaving.controller';
import { StaffLeavingService } from './staff-leaving.service';
import { TimeBlocksController } from './time-blocks.controller';
import { TimeBlocksService } from './time-blocks.service';
import { VisitCalendarController } from './visit-calendar.controller';
import { VisitCalendarService } from './visit-calendar.service';
import {
  AppointmentPhotosController,
  CustomerPhotosController,
  ResultPhotosController,
  PublicVisitPhotosController,
} from './visit-photos.controller';
import { PhotoLinks } from './photo-links';
import { ResultPhotosService } from './result-photos.service';
import { VisitPhotosService } from './visit-photos.service';
import { RebookReminderController } from './rebook-reminder.controller';
import { RebookReminderService } from './rebook-reminder.service';

@Module({
  imports: [
    AuditLogModule,
    OrganizationsModule,
    SchedulingModule,
    LoyaltyModule,
    CancellationGuardModule,
  ],
  controllers: [
    PublicBookingController,
    BookingFunnelController,
    AppointmentsController,
    CustomersController,
    MyClientsController,
    CustomerPrivacyController,
    TimeBlocksController,
    CalendarController,
    NotificationsController,
    VisitCalendarController,
    PublicVisitPhotosController,
    AppointmentPhotosController,
    CustomerPhotosController,
    ResultPhotosController,
    RebookReminderController,
    InternalUseController,
    StockOrdersController,
    ProductsController,
    CounterSalesController,
    StaffLeavingController,
  ],
  providers: [
    AutoCompleteService,
    AppointmentWriter,
    BookingFunnelService,
    AppointmentsService,
    CalendarService,
    CustomerPrivacyService,
    CustomersService,
    CustomerMergeService,
    CustomersExportService,
    NotificationsService,
    OutboxService,
    PublicBookingService,
    TimeBlocksService,
    VisitCalendarService,
    PhotoLinks,
    ResultPhotosService,
    VisitPhotosService,
    RebookReminderService,
    InternalUseService,
    StockOrdersService,
    ProductsService,
    CounterSalesService,
    StaffLeavingService,
    { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor },
  ],
  exports: [
    BookingFunnelService,
    AppointmentWriter,
    AppointmentsService,
    CustomerPrivacyService,
    NotificationsService,
    OutboxService,
    PublicBookingService,
    VisitCalendarService,
    VisitPhotosService,
    RebookReminderService,
    ProductsService,
  ],
})
export class BookingModule {}
