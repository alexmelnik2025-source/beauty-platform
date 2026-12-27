import { Body, Controller, Get, Param, ParseUUIDPipe, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentAuth } from '../auth/decorators';
import { notFound } from '../common/app-exception';
import { ApiZodBody, ApiZodResponse } from '../common/openapi';
import type { AuthContext, MembershipContext } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { CurrentMembership, MembershipGuard } from '../organizations/membership.guard';
import {
  type MonthlyGoal,
  monthlyGoalSchema,
  type MyAnalysis,
  myAnalysisSchema,
  MyAnalysisService,
  type SetMonthlyGoalInput,
  setMonthlyGoalSchema,
} from './my-analysis.service';

const uuid = (what: string) => new ParseUUIDPipe({ exceptionFactory: () => notFound(what) });

/** «Мой анализ» (owner 26.12.2026): a specialist's own numbers; the owner's for every specialist. */
@ApiTags('reports')
@ApiBearerAuth()
@Controller('organizations/:orgId/locations/:locationId/my-analysis')
@UseGuards(MembershipGuard)
export class MyAnalysisController {
  constructor(private readonly analysis: MyAnalysisService) {}

  @Get()
  @ApiOperation({
    summary: 'A specialist’s earnings and returning clients',
    description:
      'This month so far against the month before, and how many clients come back within 3 and 6 months. Without staffId: the caller’s own, with "viewOwnEarnings" (403 otherwise). staffId (another specialist) only for owners, managers and staff who see «Raporty»; anyone else gets 403. 404 for someone who is not a specialist of the location.',
  })
  @ApiQuery({ name: 'staffId', required: false })
  @ApiZodResponse(myAnalysisSchema)
  get(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Query('staffId') staffId?: string,
  ): Promise<MyAnalysis> {
    return this.analysis.get(m, auth.userId, locationId, staffId);
  }

  @Put('goal')
  @ApiOperation({
    summary: 'Set, change or remove one’s own monthly goal',
    description:
      'Only the caller’s own (404 for someone who is not a specialist of the location), with "viewOwnEarnings" as above. version: 0 before the first save; 409 VERSION_CONFLICT when another phone saved first.',
  })
  @ApiZodBody(setMonthlyGoalSchema)
  @ApiZodResponse(monthlyGoalSchema)
  setGoal(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Body(new ZodValidationPipe(setMonthlyGoalSchema)) body: SetMonthlyGoalInput,
  ): Promise<MonthlyGoal> {
    return this.analysis.setGoal(m, auth.userId, locationId, body);
  }
}
