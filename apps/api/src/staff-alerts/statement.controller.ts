import {
  Controller,
  Get,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { z } from 'zod';
import { CurrentAuth } from '../auth/decorators';
import { AppException, notFound } from '../common/app-exception';
import { ApiZodResponse, responseSchema } from '../common/openapi';
import type { AuthContext, MembershipContext } from '../common/request-context';
import { statementFieldsSchema } from '../common/system.responses';
import { CurrentMembership, MembershipGuard } from '../organizations/membership.guard';
import { LocationAccessService } from '../organizations/location-access.service';
import { localToday } from '../scheduling/time';
import { MonthlyReports } from './monthly';

const uuid = (what: string) => new ParseUUIDPipe({ exceptionFactory: () => notFound(what) });

export const staffStatementSchema = responseSchema('StaffStatement', statementFieldsSchema);
export type StaffStatementResponse = z.infer<typeof staffStatementSchema>;

/** AU-C10: «Moje rozliczenie» — a specialist's own numbers of a month. */
@ApiTags('reports')
@ApiBearerAuth()
@Controller('organizations/:orgId/locations/:locationId/my-statement')
@UseGuards(MembershipGuard)
export class StatementController {
  constructor(
    private readonly monthly: MonthlyReports,
    private readonly access: LocationAccessService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'A specialist’s statement of one month',
    description:
      'Without staffId: the caller’s own, with viewOwnEarnings or access to all reports (403 otherwise). staffId (another specialist) only for owners, managers and staff who see «Raporty»; anyone else gets 403.',
  })
  @ApiQuery({ name: 'month', description: 'YYYY-MM' })
  @ApiQuery({ name: 'staffId', required: false })
  @ApiZodResponse(staffStatementSchema)
  async get(
    @CurrentAuth() auth: AuthContext,
    @CurrentMembership() m: MembershipContext,
    @Param('locationId', uuid('Location')) locationId: string,
    @Query('month') month: string,
    @Query('staffId') staffId?: string,
  ): Promise<StaffStatementResponse> {
    const location = await this.access.readable(m, locationId);
    const requested = String(month ?? '');
    if (
      /^\d{4}-(0[1-9]|1[0-2])$/.test(requested) &&
      requested > localToday(Date.now(), location.timezone).slice(0, 7)
    ) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'month: cannot be in the future',
      );
    }
    return this.monthly.myStatement(m, auth.userId, locationId, requested, staffId);
  }
}
