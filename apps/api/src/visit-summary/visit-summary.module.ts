import { Module } from '@nestjs/common';
import { VisitSummaryService } from './visit-summary.service';

/** «Czym Cię stylizowaliśmy» after the visit (email + push to the client app). */
@Module({
  providers: [VisitSummaryService],
  exports: [VisitSummaryService],
})
export class VisitSummaryModule {}
