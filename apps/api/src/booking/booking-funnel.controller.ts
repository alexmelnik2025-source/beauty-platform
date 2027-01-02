import { Body, Controller, HttpCode, HttpStatus, Param, Post, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import { ApiZodBody } from '../common/openapi';
import { RateLimiterService } from '../common/rate-limiter.service';
import type { AppRequest } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { bookingEventSchema, type BookingEventInput } from './booking-funnel.schemas';
import { BookingFunnelService } from './booking-funnel.service';

@ApiTags('public booking')
@Public()
@Controller('public/locations/:slug/booking-events')
export class BookingFunnelController {
  constructor(
    private readonly funnel: BookingFunnelService,
    private readonly limiter: RateLimiterService,
  ) {}

  @Post()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'A step of the booking, only to count it',
    description:
      'No name, address, device or client id is taken or kept; the random attemptId is deleted ' +
      'within a day. Send without waiting and ignore the answer. Choosing a time, codes, booking, ' +
      'lost times and ended holds are counted by the server: send attemptId with the hold.',
  })
  @ApiZodBody(bookingEventSchema)
  add(
    @Req() req: AppRequest,
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(bookingEventSchema)) body: BookingEventInput,
  ): void {
    this.limiter.hit(`public:booking-events:ip:${req.ip}`, 120, 60_000);
    this.funnel.seen(slug, body);
  }
}
