import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import {
  funnelQuerySchema,
  funnelSchema,
  type FunnelQuery,
  type FunnelResponse,
} from '../booking/booking-funnel.schemas';
import { BookingFunnelService } from '../booking/booking-funnel.service';
import { ApiZodResponse } from '../common/openapi';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { PlatformAdminGuard } from './platform-admin.guard';

@ApiTags('platform admin')
@ApiBearerAuth()
@Controller('admin/booking-funnel')
@UseGuards(PlatformAdminGuard)
export class AdminBookingFunnelController {
  constructor(private readonly funnel: BookingFunnelService) {}

  @Get()
  @ApiOperation({
    summary: 'Where clients leave the booking: steps per salon or day, app and web, new and not',
    description: 'Each attempt once per step, on the salon’s local day of its first step.',
  })
  @ApiQuery({ name: 'from', required: true, example: '2027-01-01' })
  @ApiQuery({ name: 'to', required: true, example: '2027-01-31' })
  @ApiQuery({ name: 'by', required: false, enum: ['total', 'salon', 'day'] })
  @ApiQuery({ name: 'salon', required: false, description: 'Only this salon (slug)' })
  @ApiZodResponse(funnelSchema)
  report(
    @Query(new ZodValidationPipe(funnelQuerySchema)) query: FunnelQuery,
  ): Promise<FunnelResponse> {
    return this.funnel.report(query);
  }
}
