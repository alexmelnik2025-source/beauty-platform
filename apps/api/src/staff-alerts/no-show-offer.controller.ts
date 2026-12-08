import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentAuth } from '../auth/decorators';
import { notFound } from '../common/app-exception';
import { ApiZodResponse } from '../common/openapi';
import type { AuthContext, MembershipContext } from '../common/request-context';
import { CurrentMembership, MembershipGuard } from '../organizations/membership.guard';
import {
  NoShowOfferService,
  rebookOfferSchema,
  type RebookOfferResponse,
} from './no-show-offer.service';

const uuid = (what: string) => new ParseUUIDPipe({ exceptionFactory: () => notFound(what) });

/** AU-C8: «Wyślij propozycję nowego terminu» after «Nie przyszedł». */
@ApiTags('appointments')
@ApiBearerAuth()
@Controller('organizations/:orgId/locations/:locationId/appointments/:appointmentId/rebook-offer')
@UseGuards(MembershipGuard)
export class NoShowOfferController {
  constructor(private readonly offers: NoShowOfferService) {}

  @Get()
  @ApiOperation({ summary: 'Whether «Umów nowy termin» can be sent to the client, or was sent' })
  @ApiZodResponse(rebookOfferSchema)
  get(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Param('appointmentId', uuid('Appointment')) appointmentId: string,
  ): Promise<RebookOfferResponse> {
    return this.offers.get(m, auth.userId, locationId, appointmentId);
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Send the client of a «Nie przyszedł» visit one e-mail «Umów nowy termin»',
    description:
      'Transactional, with the booking link. 409 FEATURE_OFF (the salon has not switched it on), NOT_A_NO_SHOW, ALREADY_SENT (once per visit).',
  })
  @ApiZodResponse(rebookOfferSchema)
  send(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Param('appointmentId', uuid('Appointment')) appointmentId: string,
  ): Promise<RebookOfferResponse> {
    return this.offers.send(m, auth.userId, locationId, appointmentId);
  }
}
