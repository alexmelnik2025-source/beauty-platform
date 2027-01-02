import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiExcludeController, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ConfirmAgain, PlatformAdminGuard } from '../admin/platform-admin.guard';
import { CurrentAuth, Public } from '../auth/decorators';
import { notFound } from '../common/app-exception';
import { ApiZodBody, ApiZodResponse } from '../common/openapi';
import type { AuthContext, MembershipContext } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import {
  CurrentMembership,
  MembershipGuard,
  RequireRoles,
} from '../organizations/membership.guard';
import {
  answerSchema,
  caseListQuerySchema,
  contentDecisionSchema,
  decisionSchema,
  salonReportSchema,
  type CaseListQuery,
  type ContentDecision,
  type DecisionInput,
  type SalonReportInput,
} from './complaints.schemas';
import { ComplaintsService } from './complaints.service';

const uuid = (what: string) => new ParseUUIDPipe({ exceptionFactory: () => notFound(what) });

@ApiTags('reviews')
@ApiBearerAuth()
@UseGuards(MembershipGuard)
@Controller('organizations/:orgId/locations/:locationId/reports')
export class SalonReportsController {
  constructor(private readonly complaints: ComplaintsService) {}

  @Post()
  @RequireRoles('owner', 'manager')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Complain to the platform about a review of this location',
    description: 'Once about one review; 10 complaints of one person in 24 hours, then 429.',
  })
  @ApiZodBody(salonReportSchema)
  add(
    @CurrentMembership() m: MembershipContext,
    @CurrentAuth() auth: AuthContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Body(new ZodValidationPipe(salonReportSchema)) body: SalonReportInput,
  ): Promise<void> {
    return this.complaints.addBySalon(m, auth.userId, locationId, body);
  }
}

/** N97: the page the letter about a hidden photo or review links to. */
@ApiTags('public')
@Public()
@Controller('public/content-decisions/:token')
export class ContentDecisionController {
  constructor(private readonly complaints: ComplaintsService) {}

  @Get()
  @ApiOperation({ summary: 'What was hidden, why, and until when to answer' })
  @ApiZodResponse(contentDecisionSchema)
  get(@Param('token') token: string): Promise<ContentDecision> {
    return this.complaints.decision(token);
  }

  @Put('answer')
  @ApiOperation({
    summary: 'Answer the decision',
    description: '14 days, and until the platform decides again; then 409 ANSWER_CLOSED.',
  })
  @ApiZodBody(answerSchema)
  @ApiZodResponse(contentDecisionSchema)
  answer(
    @Param('token') token: string,
    @Body(new ZodValidationPipe(answerSchema)) { text }: { text: string },
  ): Promise<ContentDecision> {
    return this.complaints.answer(token, text);
  }
}

// Internal platform dashboard only, outside the shared client SDK.
@ApiExcludeController()
@Controller('admin/reports')
@UseGuards(PlatformAdminGuard)
export class AdminReportsController {
  constructor(private readonly complaints: ComplaintsService) {}

  @Get()
  list(@Query(new ZodValidationPipe(caseListQuerySchema)) query: CaseListQuery) {
    return this.complaints.list(query);
  }

  @Post(':id/decision')
  @HttpCode(HttpStatus.OK)
  @ConfirmAgain(true)
  decide(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid('Complaint')) id: string,
    @Body(new ZodValidationPipe(decisionSchema)) body: DecisionInput,
  ) {
    return this.complaints.decide(auth.userId, id, body);
  }
}
