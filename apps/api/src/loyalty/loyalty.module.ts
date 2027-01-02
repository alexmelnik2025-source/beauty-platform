import { Module } from '@nestjs/common';
import { OrganizationsModule } from '../organizations/organizations.module';
import { LoyaltyController } from './loyalty.controller';
import { LoyaltyExpiryService } from './loyalty-expiry.service';
import { LoyaltyLedger } from './loyalty-ledger';
import { LoyaltyResultsService } from './loyalty-results';
import { LoyaltyService } from './loyalty.service';
import { ReferralService } from './referral';
import { ReferralController } from './referral.controller';
import { VisitCoupons } from './visit-coupons';

@Module({
  imports: [OrganizationsModule],
  controllers: [LoyaltyController, ReferralController],
  providers: [
    LoyaltyService,
    LoyaltyResultsService,
    LoyaltyLedger,
    VisitCoupons,
    LoyaltyExpiryService,
    ReferralService,
  ],
  exports: [LoyaltyLedger, VisitCoupons],
})
export class LoyaltyModule {}
