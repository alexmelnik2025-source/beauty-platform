import {
  applyDecorators,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { LOCALES } from '../auth/auth.schemas';
import { CurrentAuth, Public } from '../auth/decorators';
import { notFound } from '../common/app-exception';
import { ApiZodBody, ApiZodResponse } from '../common/openapi';
import { RateLimiterService } from '../common/rate-limiter.service';
import type { AppRequest, AuthContext, MembershipContext } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { CurrentMembership, MembershipGuard } from '../organizations/membership.guard';
import {
  askConsentSchema,
  feedQuery,
  invibFeedSchema,
  invibSettingsBody,
  invibSettingsSchema,
  invibStylesSchema,
  invibWorkSchema,
  stylesQuery,
  visitWorkSchema,
  workQuery,
  type AskConsentInput,
  type FeedQuery,
  type WorkQuery,
} from './invib.schemas';
import { InvibService } from './invib.service';
import { named, STYLE_KEYS, stylesLike } from './styles';

const uuid = (what: string) => new ParseUUIDPipe({ exceptionFactory: () => notFound(what) });
const Num = (name: string) => ApiQuery({ name, required: false, type: Number });
const Place = () => applyDecorators(Num('latitude'), Num('longitude'));
const Words = () => applyDecorators(ApiQuery({ name: 'locale', required: false, enum: LOCALES }));
const ImageBody = () =>
  applyDecorators(
    ApiConsumes('image/jpeg', 'image/png', 'image/webp'),
    ApiBody({
      description: 'The picture itself (not a form), at most 3 MB',
      schema: { type: 'string', format: 'binary' },
    }),
  );

/** InVib for everybody: only works whose client agreed. */
@ApiTags('public')
@Public()
@Controller('public/invib')
export class PublicInvibController {
  constructor(
    private readonly invib: InvibService,
    private readonly limiter: RateLimiterService,
  ) {}

  @Get('styles')
  @ApiOperation({
    summary: 'The ready list of haircuts, in the language asked for',
    description: 'With `q`, only haircuts whose name in any language has the typed words.',
  })
  @Words()
  @ApiQuery({ name: 'q', required: false, type: String })
  @ApiZodResponse(invibStylesSchema)
  styles(
    @Req() req: AppRequest,
    @Query(new ZodValidationPipe(stylesQuery)) { locale, q }: { locale: 'pl'; q?: string },
  ) {
    this.limiter.hit(`public:ip:${req.ip}`, 300, 60_000);
    const all = named(locale);
    if (!q) return all;
    const like = new Set<string>(stylesLike(q));
    return { styles: all.styles.filter((s) => like.has(s.key)), traits: [] };
  }

  @Get()
  @ApiOperation({ summary: 'The feed: photos only, the newest first' })
  @ApiQuery({ name: 'style', required: false, enum: STYLE_KEYS })
  @Place()
  @Num('radiusKm')
  @ApiQuery({ name: 'city', required: false, type: String })
  @ApiQuery({ name: 'cursor', required: false, type: String })
  @Num('limit')
  @ApiZodResponse(invibFeedSchema)
  feed(@Req() req: AppRequest, @Query(new ZodValidationPipe(feedQuery)) query: FeedQuery) {
    this.limiter.hit(`public:ip:${req.ip}`, 300, 60_000);
    return this.invib.feed(query);
  }

  @Get(':workId')
  @ApiOperation({ summary: 'One work: the service, its author and the salon' })
  @Words()
  @Place()
  @ApiZodResponse(invibWorkSchema)
  work(
    @Req() req: AppRequest,
    @Param('workId', uuid('Work')) id: string,
    @Query(new ZodValidationPipe(workQuery)) query: WorkQuery,
  ) {
    this.limiter.hit(`public:ip:${req.ip}`, 300, 60_000);
    return this.invib.work(id, query);
  }
}

/** The work of one finished visit: its specialist, the owner and managers. */
@ApiTags('invib')
@ApiBearerAuth()
@Controller('organizations/:orgId/locations/:locationId/appointments/:appointmentId/invib')
@UseGuards(MembershipGuard)
export class VisitInvibController {
  constructor(private readonly invib: InvibService) {}

  @Get()
  @ApiOperation({ summary: 'The work of this visit, and whether one can be added' })
  @ApiZodResponse(visitWorkSchema)
  get(
    @CurrentMembership() m: MembershipContext,
    @CurrentAuth() auth: AuthContext,
    @Param('locationId', uuid('Location')) loc: string,
    @Param('appointmentId', uuid('Appointment')) visit: string,
  ) {
    return this.invib.ofVisit(m, auth.userId, loc, visit);
  }

  @Put('photo')
  @ImageBody()
  @ApiOperation({
    summary: 'The photo of the work (a draft: nobody is asked yet)',
    description:
      '409 VISIT_NOT_DONE, WORK_EXISTS (already sent), CLIENT_REFUSED (not asked twice) or ' +
      'PORTFOLIO_FULL.',
  })
  @ApiZodResponse(visitWorkSchema)
  photo(
    @CurrentMembership() m: MembershipContext,
    @CurrentAuth() auth: AuthContext,
    @Param('locationId', uuid('Location')) loc: string,
    @Param('appointmentId', uuid('Appointment')) visit: string,
    @Req() req: AppRequest,
  ) {
    return this.invib.addPhoto(m, auth.userId, loc, visit, req);
  }

  @Put('before')
  @ImageBody()
  @ApiOperation({ summary: 'The "before" photo of a draft' })
  @ApiZodResponse(visitWorkSchema)
  before(
    @CurrentMembership() m: MembershipContext,
    @CurrentAuth() auth: AuthContext,
    @Param('locationId', uuid('Location')) loc: string,
    @Param('appointmentId', uuid('Appointment')) visit: string,
    @Req() req: AppRequest,
  ) {
    return this.invib.setBefore(m, auth.userId, loc, visit, req);
  }

  @Delete('before')
  @ApiOperation({ summary: 'Remove the "before" photo of a draft' })
  @ApiZodResponse(visitWorkSchema)
  removeBefore(
    @CurrentMembership() m: MembershipContext,
    @CurrentAuth() auth: AuthContext,
    @Param('locationId', uuid('Location')) loc: string,
    @Param('appointmentId', uuid('Appointment')) visit: string,
  ) {
    return this.invib.setBefore(m, auth.userId, loc, visit, null);
  }

  @Post('ask')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Name the haircut and ask the client for the consent',
    description: '409 CLIENT_HAS_NO_ACCOUNT: the client agrees in the app. Repeating asks once.',
  })
  @ApiZodBody(askConsentSchema)
  @ApiZodResponse(visitWorkSchema)
  ask(
    @CurrentMembership() m: MembershipContext,
    @CurrentAuth() auth: AuthContext,
    @Param('locationId', uuid('Location')) loc: string,
    @Param('appointmentId', uuid('Appointment')) visit: string,
    @Body(new ZodValidationPipe(askConsentSchema)) body: AskConsentInput,
  ) {
    return this.invib.ask(m, auth.userId, loc, visit, body);
  }
}

@ApiTags('invib')
@ApiBearerAuth()
@Controller('organizations/:orgId/locations/:locationId/invib')
@UseGuards(MembershipGuard)
export class SalonInvibController {
  constructor(private readonly invib: InvibService) {}

  @Get('settings')
  @ApiZodResponse(invibSettingsSchema)
  settings(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) loc: string,
  ) {
    return this.invib.settings(m, loc);
  }

  @Put('settings')
  @ApiOperation({ summary: 'Look at works before they are shown (owner)' })
  @ApiZodBody(invibSettingsBody)
  @ApiZodResponse(invibSettingsSchema)
  setSettings(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) loc: string,
    @Body(new ZodValidationPipe(invibSettingsBody)) body: { review: boolean },
  ) {
    return this.invib.setSettings(m, loc, body);
  }

  @Post('works/:workId/approve')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Show a work that waits for the salon (owner, manager)' })
  approve(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) loc: string,
    @Param('workId', uuid('Work')) id: string,
  ): Promise<void> {
    return this.invib.approve(m, loc, id);
  }
}
