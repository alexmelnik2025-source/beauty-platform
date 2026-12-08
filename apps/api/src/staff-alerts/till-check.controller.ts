import { Body, Controller, Get, Param, ParseUUIDPipe, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentAuth } from '../auth/decorators';
import { notFound } from '../common/app-exception';
import { ApiZodBody, ApiZodResponse } from '../common/openapi';
import type { AuthContext, MembershipContext } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { CurrentMembership, MembershipGuard } from '../organizations/membership.guard';
import {
  TillCheckService,
  tillCardSchema,
  tillCheckQuerySchema,
  tillCheckSchema,
  type TillCardInput,
  type TillCheckResponse,
} from './till-check.service';

const uuid = (what: string) => new ParseUUIDPipe({ exceptionFactory: () => notFound(what) });

/** AU-C3: «Kontrola kasy» at «Zamknij kasę» — a warning only, it changes no money. */
@ApiTags('reports')
@ApiBearerAuth()
@Controller('organizations/:orgId/locations/:locationId/till-check')
@UseGuards(MembershipGuard)
export class TillCheckController {
  constructor(private readonly checks: TillCheckService) {}

  @Get()
  @ApiOperation({ summary: 'Cash and card differences of a day and of its week, with warnings' })
  @ApiQuery({ name: 'date', description: 'YYYY-MM-DD' })
  @ApiZodResponse(tillCheckSchema)
  get(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Query(new ZodValidationPipe(tillCheckQuerySchema)) query: { date: string },
  ): Promise<TillCheckResponse> {
    return this.checks.get(m, locationId, query.date);
  }

  @Put('card')
  @ApiOperation({
    summary: 'The card terminal’s total of a day (null removes it); answers the check',
  })
  @ApiZodBody(tillCardSchema)
  @ApiZodResponse(tillCheckSchema)
  setCard(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Body(new ZodValidationPipe(tillCardSchema)) body: TillCardInput,
  ): Promise<TillCheckResponse> {
    return this.checks.setCard(m, auth.userId, locationId, body);
  }
}
