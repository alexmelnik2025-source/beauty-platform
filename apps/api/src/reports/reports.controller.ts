import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiExcludeEndpoint,
  ApiHeader,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentAuth } from '../auth/decorators';
import { notFound } from '../common/app-exception';
import { ApiZodBody, ApiZodResponse } from '../common/openapi';
import type { AuthContext, MembershipContext } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { CurrentMembership, MembershipGuard } from '../organizations/membership.guard';
import { CommissionsService } from './commissions.service';
import {
  dayNetSchema,
  dayReportSchema,
  daySummarySchema,
  salonReportSchema,
  staffCommissionsSchema,
  teamRatesSchema,
  tillCloseSchema,
  tillHistorySchema,
  type DayNet,
  type DayReport,
  type SalonReport,
  type StaffCommissionsResponse,
  type TeamRatesResponse,
  type TillCloseResponse,
  type TillHistoryResponse,
} from './reports.responses';
import {
  closeTillSchema,
  rateChangeSchema,
  dayMoneyQuery,
  type RateChange,
  reportQuerySchema,
  sharedRuleSchema,
  staffCommissionSchema,
  tillCloseQuerySchema,
  tillMovementSchema,
  visitsCsvQuerySchema,
  type CloseTillInput,
  type ReportQuery,
  type SharedRuleInput,
  type StaffCommissionInput,
  type TillCloseQuery,
  type TillMovementInput,
  type VisitsCsvQuery,
} from './reports.schemas';
import { CSV_LOCALES } from './visits-csv';
import { ReportsService } from './reports.service';
import { settlementSchema, finishSchema, type Finish } from './settlement';
import { reminderActionSchema, type ReminderAction } from './shift-reminders';
import {
  SalesTaxSettingsService,
  salesTaxSettingsInput,
  salesTaxSettingsSchema,
  type SalesTaxSettingsInput,
  type SalesTaxSettingsResponse,
} from './sales-tax-settings.service';
import { TillCloseService } from './till-close.service';
import {
  VatSettingsService,
  vatSettingsInput,
  vatSettingsSchema,
  type VatSettingsInput,
  type VatSettingsResponse,
} from './vat-settings.service';
import {
  type DayPlan,
  dayPlanSchema,
  type PlanSettings,
  planSettingsSchema,
  type SavePlan,
  savePlanSchema,
  SalonPlanService,
} from './salon-plan.service';

const locationIdPipe = new ParseUUIDPipe({ exceptionFactory: () => notFound('Location') });
const staffIdPipe = new ParseUUIDPipe({ exceptionFactory: () => notFound('Staff member') });
const movementIdPipe = new ParseUUIDPipe({ exceptionFactory: () => notFound('Till movement') });

@ApiTags('reports')
@ApiBearerAuth()
@Controller('organizations/:orgId/locations/:locationId/reports')
@UseGuards(MembershipGuard)
export class ReportsController {
  constructor(
    private readonly reports: ReportsService,
    private readonly till: TillCloseService,
    private readonly commissions: CommissionsService,
    private readonly vat: VatSettingsService,
    private readonly salesTax: SalesTaxSettingsService,
    private readonly plan: SalonPlanService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Salon report for a period: visits, revenue, clients, by specialist, service and day',
    description:
      'Owners and managers: the whole salon. A specialist: only their own visits, and only with the "viewOwnEarnings" permission (403 otherwise). At most 366 days.',
  })
  @ApiQuery({ name: 'from', example: '2026-11-01' })
  @ApiQuery({ name: 'to', example: '2026-11-30' })
  @ApiQuery({ name: 'granularity', required: false, enum: ['day', 'month'] })
  @ApiZodResponse(salonReportSchema)
  get(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', locationIdPipe) locationId: string,
    @Query(new ZodValidationPipe(reportQuerySchema)) query: ReportQuery,
  ): Promise<SalonReport> {
    return this.reports.get(m, auth.userId, locationId, query);
  }

  @Get('settlement')
  @ApiOperation({
    summary: 'Local booking totals or shifts, restricted to own staff profiles for specialists',
  })
  @ApiQuery({ name: 'date', example: '2026-12-17' })
  @ApiZodResponse(settlementSchema)
  settlement(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', locationIdPipe) id: string,
    @Query(new ZodValidationPipe(tillCloseQuerySchema)) query: TillCloseQuery,
  ) {
    return this.till.day(m, auth.userId, id, query.date);
  }

  @Put('settlement')
  @ApiOperation({ summary: 'Finish a reviewed shift, rejecting stale or incomplete payments' })
  @ApiZodBody(finishSchema)
  @ApiZodResponse(settlementSchema)
  finish(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', locationIdPipe) id: string,
    @Body(new ZodValidationPipe(finishSchema)) input: Finish,
  ) {
    return this.till.finish(m, auth.userId, id, input);
  }

  @Put('settlement/reminder')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  @ApiOperation({
    summary: 'Snooze your shift once or unlock yesterday for a specialist (owner only)',
  })
  @ApiZodBody(reminderActionSchema)
  reminder(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', locationIdPipe) id: string,
    @Body(new ZodValidationPipe(reminderActionSchema)) input: ReminderAction,
  ) {
    return this.till.reminder(m, auth.userId, id, input);
  }

  @Get('day-summary')
  @ApiOperation({ summary: 'Paid visits by specialist and tender on a salon-local day' })
  @ApiQuery({ name: 'date', example: '2026-12-04' })
  @ApiZodResponse(daySummarySchema)
  daySummary(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', locationIdPipe) locationId: string,
    @Query(new ZodValidationPipe(dayMoneyQuery)) query: TillCloseQuery & { withSteps?: string },
  ) {
    return this.reports.daySummary(m, auth.userId, locationId, query.date, query.withSteps === '1');
  }

  @Get('day-net')
  @ApiOperation({
    summary: 'What a salon-local day brought and what stays with the salon, line by line',
    description:
      'Owners only (403 otherwise): VAT and purchase costs. The same visits, sales, shop orders and commissions as day-summary.',
  })
  @ApiQuery({ name: 'date', example: '2026-12-25' })
  @ApiZodResponse(dayNetSchema)
  dayNet(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', locationIdPipe) locationId: string,
    @Query(new ZodValidationPipe(tillCloseQuerySchema)) query: TillCloseQuery,
  ): Promise<DayNet> {
    return this.reports.dayNet(m, auth.userId, locationId, query.date);
  }

  @Get('day-report')
  @ApiOperation({
    summary: 'A salon-local day by specialist, with the products sold without one',
    description:
      'The money of day-summary and day-net, each amount exactly once. Managers get no VAT, purchase costs or net; a specialist only their own day, with "own earnings" allowed.',
  })
  @ApiQuery({ name: 'date', example: '2026-12-26' })
  @ApiZodResponse(dayReportSchema)
  dayReport(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', locationIdPipe) locationId: string,
    @Query(new ZodValidationPipe(tillCloseQuerySchema)) query: TillCloseQuery,
  ): Promise<DayReport> {
    return this.reports.dayReport(m, auth.userId, locationId, query.date);
  }

  @Get('plan')
  @ApiOperation({
    summary: '"Plan na dziś": the target, what is booked and what is earned on a salon-local day',
    description:
      'The whole salon for owners, managers and staff with the reports. A specialist gets their own or the whole plan only when the owner allowed it; otherwise visible is false and there are no numbers.',
  })
  @ApiQuery({ name: 'date', example: '2027-01-02' })
  @ApiZodResponse(dayPlanSchema)
  dayPlan(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', locationIdPipe) locationId: string,
    @Query(new ZodValidationPipe(tillCloseQuerySchema)) query: TillCloseQuery,
  ): Promise<DayPlan> {
    return this.plan.day(m, auth.userId, locationId, query.date);
  }

  @Get('plan-settings')
  @ApiOperation({ summary: '"Cele": what a full day should bring, by specialist (owner only)' })
  @ApiZodResponse(planSettingsSchema)
  planSettings(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', locationIdPipe) locationId: string,
  ): Promise<PlanSettings> {
    return this.plan.settings(m, locationId);
  }

  @Put('plan-settings')
  @ApiOperation({
    summary: 'Save the salon’s plan from a day on (owner only)',
    description:
      'Days before `from` keep their target. 409 VERSION_CONFLICT when somebody saved first.',
  })
  @ApiZodBody(savePlanSchema)
  @ApiZodResponse(planSettingsSchema)
  savePlan(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', locationIdPipe) locationId: string,
    @Body(new ZodValidationPipe(savePlanSchema)) body: SavePlan,
  ): Promise<PlanSettings> {
    return this.plan.save(m, auth.userId, locationId, body);
  }

  @Get('vat-settings')
  @ApiOperation({
    summary: 'VAT of the location and what the percents of specialists are counted from',
    description: 'Owners only (403 otherwise).',
  })
  @ApiZodResponse(vatSettingsSchema)
  vatSettings(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', locationIdPipe) locationId: string,
  ): Promise<VatSettingsResponse> {
    return this.vat.get(m, locationId);
  }

  @Put('vat-settings')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Set VAT and what the percents of specialists are counted from',
    description:
      "Owners only (403 otherwise). A VAT payer needs both rates; percents have at most one decimal place. A field left out (or a null rate) stays as it was. The change applies from today in the salon's time and the last one of a day wins; the VAT answer of the first day also covers all earlier days, a commission base never does. A salon in the USA has sales tax instead: 409 TAX_NOT_IN_COUNTRY.",
  })
  @ApiZodBody(vatSettingsInput)
  @ApiZodResponse(vatSettingsSchema)
  setVatSettings(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', locationIdPipe) locationId: string,
    @Body(new ZodValidationPipe(vatSettingsInput)) body: VatSettingsInput,
  ): Promise<VatSettingsResponse> {
    return this.vat.set(m, auth.userId, locationId, body);
  }

  @Get('sales-tax-settings')
  @ApiOperation({
    summary: 'Sales tax of a salon in the USA',
    description:
      'Owners only (403 otherwise). A salon in another country has VAT instead: 409 TAX_NOT_IN_COUNTRY.',
  })
  @ApiZodResponse(salesTaxSettingsSchema)
  salesTaxSettings(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', locationIdPipe) locationId: string,
  ): Promise<SalesTaxSettingsResponse> {
    return this.salesTax.get(m, locationId);
  }

  @Put('sales-tax-settings')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Set the sales tax of a salon in the USA',
    description:
      "Owners only (403 otherwise). Both rates are added on top of the prices when a visit or a sale is paid. The change applies from today in the salon's time and the last one of a day wins; visits of earlier days and everything already paid keep their amounts. Another country: 409 TAX_NOT_IN_COUNTRY.",
  })
  @ApiZodBody(salesTaxSettingsInput)
  @ApiZodResponse(salesTaxSettingsSchema)
  setSalesTaxSettings(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', locationIdPipe) locationId: string,
    @Body(new ZodValidationPipe(salesTaxSettingsInput)) body: SalesTaxSettingsInput,
  ): Promise<SalesTaxSettingsResponse> {
    return this.salesTax.set(m, auth.userId, locationId, body);
  }

  @Get('visits-csv')
  @ApiOperation({
    summary: 'Every visit of a period as a CSV file for the accountant',
    description:
      'Same access as the report. UTF-8 with a byte order mark, ";" between columns, decimal comma (point for en); no client contacts.',
  })
  @ApiQuery({ name: 'from', example: '2026-11-01' })
  @ApiQuery({ name: 'to', example: '2026-11-30' })
  @ApiQuery({ name: 'locale', required: false, enum: CSV_LOCALES })
  @ApiProduces('text/csv')
  @ApiOkResponse({ description: 'The CSV file', schema: { type: 'string' } })
  async visitsCsv(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', locationIdPipe) locationId: string,
    @Query(new ZodValidationPipe(visitsCsvQuerySchema)) query: VisitsCsvQuery,
    @Res() res: Response,
  ): Promise<void> {
    const { csv, fileName } = await this.reports.visitsCsv(
      m,
      auth.userId,
      locationId,
      query,
      query.locale,
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(csv);
  }

  @Get('payout-csv')
  @ApiOperation({
    summary: '"CSV wypłat": what each specialist earned in a period — commission, tips, total',
    description:
      'Task 391. Owners and managers of the location only (a specialist gets 403). One line for every specialist with a visit in the period, then a total. Same file format as visits-csv; no client data.',
  })
  @ApiQuery({ name: 'from', example: '2026-11-01' })
  @ApiQuery({ name: 'to', example: '2026-11-30' })
  @ApiQuery({ name: 'locale', required: false, enum: CSV_LOCALES })
  @ApiProduces('text/csv')
  @ApiOkResponse({ description: 'The CSV file', schema: { type: 'string' } })
  async payoutCsv(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', locationIdPipe) locationId: string,
    @Query(new ZodValidationPipe(visitsCsvQuerySchema)) query: VisitsCsvQuery,
    @Res() res: Response,
  ): Promise<void> {
    const { csv, fileName } = await this.reports.payoutCsv(
      m,
      auth.userId,
      locationId,
      query,
      query.locale,
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(csv);
  }

  @Get('products-csv')
  @ApiOperation({
    summary: '"CSV sprzedaży produktów": every product sold at the visits of a period',
    description:
      'Task 422. Same access as the report (a specialist with own results: only their own visits). One line for every sale — date, time, specialist, product, quantity, price, total — then a total. Same file format as visits-csv; no client data.',
  })
  @ApiQuery({ name: 'from', example: '2026-11-01' })
  @ApiQuery({ name: 'to', example: '2026-11-30' })
  @ApiQuery({ name: 'locale', required: false, enum: CSV_LOCALES })
  @ApiProduces('text/csv')
  @ApiOkResponse({ description: 'The CSV file', schema: { type: 'string' } })
  async productsCsv(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', locationIdPipe) locationId: string,
    @Query(new ZodValidationPipe(visitsCsvQuerySchema)) query: VisitsCsvQuery,
    @Res() res: Response,
  ): Promise<void> {
    const { csv, fileName } = await this.reports.productsCsv(
      m,
      auth.userId,
      locationId,
      query,
      query.locale,
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(csv);
  }

  @Get('stock-history-csv')
  @ApiOperation({
    summary: '"CSV historii magazynu": every change of the pieces in stock in a period',
    description:
      'Task 454. Owners and managers only (a specialist gets 403). One line for every change — date, time, product, what happened (sale, sale removed, delivery, changed by hand, write-off), ± pieces, pieces after it, who, the reason of a write-off — oldest first. Same file format as visits-csv; no client data.',
  })
  @ApiQuery({ name: 'from', example: '2026-11-01' })
  @ApiQuery({ name: 'to', example: '2026-11-30' })
  @ApiQuery({ name: 'locale', required: false, enum: CSV_LOCALES })
  @ApiProduces('text/csv')
  @ApiOkResponse({ description: 'The CSV file', schema: { type: 'string' } })
  async stockHistoryCsv(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', locationIdPipe) locationId: string,
    @Query(new ZodValidationPipe(visitsCsvQuerySchema)) query: VisitsCsvQuery,
    @Res() res: Response,
  ): Promise<void> {
    const { csv, fileName } = await this.reports.stockHistoryCsv(
      m,
      auth.userId,
      locationId,
      query,
      query.locale,
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(csv);
  }

  @Get('till-csv')
  @ApiOperation({
    summary: 'The till of a period as a CSV cash journal for the accountant',
    description:
      'Task 238. Owners and managers of the location only (a specialist gets 403). One line for every cash put in or taken out and every till close, oldest first. Same file format as visits-csv.',
  })
  @ApiQuery({ name: 'from', example: '2026-11-01' })
  @ApiQuery({ name: 'to', example: '2026-11-30' })
  @ApiQuery({ name: 'locale', required: false, enum: CSV_LOCALES })
  @ApiProduces('text/csv')
  @ApiOkResponse({ description: 'The CSV file', schema: { type: 'string' } })
  async tillCsv(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', locationIdPipe) locationId: string,
    @Query(new ZodValidationPipe(visitsCsvQuerySchema)) query: VisitsCsvQuery,
    @Res() res: Response,
  ): Promise<void> {
    const { csv, fileName } = await this.till.csv(m, locationId, query);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(csv);
  }

  @Get('till-history')
  @ApiOperation({
    summary: 'Counts, recounts and removed cash movements for a salon day',
    description:
      'Owners and managers of this location only. Includes the original cashiers, amounts and times.',
  })
  @ApiQuery({ name: 'date', example: '2026-11-07' })
  @ApiZodResponse(tillHistorySchema)
  tillHistory(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', locationIdPipe) locationId: string,
    @Query(new ZodValidationPipe(tillCloseQuerySchema)) query: TillCloseQuery,
  ): Promise<TillHistoryResponse> {
    return this.till.history(m, locationId, query.date);
  }

  @Get('till-close')
  @ApiOperation({
    summary: "The day's till: what the visits paid in cash brought and the cash counted",
    description:
      'Task 232. Owners and managers of the location only (a specialist gets 403). close is null until the till of that day is counted.',
  })
  @ApiQuery({ name: 'date', example: '2026-11-07' })
  @ApiZodResponse(tillCloseSchema)
  tillClose(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', locationIdPipe) locationId: string,
    @Query(new ZodValidationPipe(tillCloseQuerySchema)) query: TillCloseQuery,
  ): Promise<TillCloseResponse> {
    return this.till.get(m, locationId, query.date);
  }

  @Put('till-close')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '"Zamknij kasę": note the cash counted in the till at the end of a day',
    description:
      'Task 232. Owners and managers only. Recounting keeps the previous count in till-history. 409 DAY_NOT_STARTED for a day after today (salon time). Only a note — no payment systems.',
  })
  @ApiZodBody(closeTillSchema)
  @ApiZodResponse(tillCloseSchema)
  closeTill(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', locationIdPipe) locationId: string,
    @Body(new ZodValidationPipe(closeTillSchema)) body: CloseTillInput,
  ): Promise<TillCloseResponse> {
    return this.till.close(m, auth.userId, locationId, body);
  }

  @Post('till-movements')
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description:
      '8–100 letters, digits, - or _. Reuse for retries of the same movement within 24 hours.',
  })
  @ApiOperation({
    summary: '"Wpłata / wypłata": note cash put into or taken out of the till on a day',
    description:
      'Task 236. Owners and managers only. kind "in" — put in (e.g. change for the day), "out" — taken out (e.g. towels, to the bank); note says why. The till should then hold the cash visits plus "in" minus "out". 409 DAY_NOT_STARTED for a day after today (salon time). Answers the till of that day.',
  })
  @ApiZodBody(tillMovementSchema)
  @ApiZodResponse(tillCloseSchema, HttpStatus.CREATED)
  addTillMovement(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', locationIdPipe) locationId: string,
    @Body(new ZodValidationPipe(tillMovementSchema)) body: TillMovementInput,
    @Headers('idempotency-key') key?: string,
  ): Promise<TillCloseResponse> {
    return this.till.addMovement(m, auth.userId, locationId, body, key);
  }

  @Delete('till-movements/:movementId')
  @ApiOperation({
    summary: 'Remove a cash movement noted by mistake',
    description: 'Task 236. Owners and managers only. Answers the till of its day.',
  })
  @ApiZodResponse(tillCloseSchema)
  removeTillMovement(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', locationIdPipe) locationId: string,
    @Param('movementId', movementIdPipe) movementId: string,
  ): Promise<TillCloseResponse> {
    return this.till.removeMovement(m, auth.userId, locationId, movementId);
  }

  // Private business app views. Keep the existing fixed commission API unchanged.
  @Get('rate-steps')
  @ApiExcludeEndpoint()
  rates(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', locationIdPipe) locationId: string,
  ) {
    return this.commissions.rates(m, auth.userId, locationId);
  }

  @Patch('commissions/:staffId')
  @ApiExcludeEndpoint()
  updateRates(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', locationIdPipe) locationId: string,
    @Param('staffId', staffIdPipe) staffId: string,
    @Body(new ZodValidationPipe(rateChangeSchema)) body: RateChange,
  ) {
    return this.commissions.set(m, auth.userId, locationId, staffId, body, true);
  }

  @Patch('commissions')
  @ApiOperation({
    summary: 'Give several specialists the same commission rule, all or nobody',
    description:
      "Owners only. `rule` is one fixed percent of services, steps by monthly revenue, or the percent of products sold; the other percent stays as it is. Each specialist gets it as if it was set for them alone: same start, history and audit entry. `before` is the rule shown to the owner: when it is no longer the current one, 409 COMMISSION_CHANGED and nothing is saved. A specialist who already has the rule is left alone, so a repeated request is safe. Active specialists of this location only (404 for others, 409 STAFF_INACTIVE for an archived one). Answers the whole team's rates.",
  })
  @ApiZodBody(sharedRuleSchema)
  @ApiZodResponse(teamRatesSchema)
  shareRule(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', locationIdPipe) locationId: string,
    @Body(new ZodValidationPipe(sharedRuleSchema)) body: SharedRuleInput,
  ): Promise<TeamRatesResponse> {
    return this.commissions.setMany(m, auth.userId, locationId, body);
  }

  @Get('commissions')
  @ApiOperation({
    summary: '"Prowizje": the commission of every specialist of the location',
    description:
      "Task 373. Owners and managers of the location only (a specialist gets 403): a commission is a team member's pay. The report then shows each specialist's revenue × commission.",
  })
  @ApiZodResponse(staffCommissionsSchema)
  listCommissions(
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', locationIdPipe) locationId: string,
  ): Promise<StaffCommissionsResponse> {
    return this.commissions.list(m, locationId);
  }

  @Put('commissions/:staffId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Set or remove (null) a specialist's commission in percent",
    description:
      'Task 373. Owners only. 0–100, at most one decimal place. Answers the whole list. Owner 08.12.2026: productCommissionPercent — the separate % of products from the start of the current month in the salon time zone (0 = none); a field left out stays as it is. A specialist with steps by monthly revenue keeps them: the percent of the first step sent back changes nothing, any other fixed percent is 409 COMMISSION_STEPS_SET.',
  })
  @ApiZodBody(staffCommissionSchema)
  @ApiZodResponse(staffCommissionsSchema)
  setCommission(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', locationIdPipe) locationId: string,
    @Param('staffId', staffIdPipe) staffId: string,
    @Body(new ZodValidationPipe(staffCommissionSchema)) body: StaffCommissionInput,
  ): Promise<StaffCommissionsResponse> {
    return this.commissions.set(m, auth.userId, locationId, staffId, body);
  }
}
