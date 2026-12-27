import { Module } from '@nestjs/common';
import { BookingModule } from '../booking/booking.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { PublicVouchersController } from './public-vouchers.controller';
import { VoucherOrdersController } from './voucher-orders.controller';
import { VoucherOrdersService } from './voucher-orders.service';
import { VisitVouchersController, VouchersController } from './vouchers.controller';
import { VouchersService } from './vouchers.service';

/** Task 490: "Bony podarunkowe". */
@Module({
  imports: [OrganizationsModule, BookingModule],
  controllers: [
    VouchersController,
    VoucherOrdersController,
    VisitVouchersController,
    PublicVouchersController,
  ],
  providers: [VouchersService, VoucherOrdersService],
  exports: [VoucherOrdersService],
})
export class VouchersModule {}
