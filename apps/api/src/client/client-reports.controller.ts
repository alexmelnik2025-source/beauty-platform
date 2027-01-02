import { Body, Controller, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import { ApiZodBody } from '../common/openapi';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { reportSchema, type ReportInput } from '../complaints/complaints.schemas';
import { ComplaintsService } from '../complaints/complaints.service';
import { ClientGuard, CurrentClient } from './client-auth';
import type { ClientAuth } from './client.service';

@ApiTags('client app')
@Public()
@UseGuards(ClientGuard)
@ApiBearerAuth()
@Controller('client/reports')
export class ClientReportsController {
  constructor(private readonly complaints: ComplaintsService) {}

  @Post()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Complain about a photo everybody sees',
    description: 'Once about one photo; 10 complaints in 24 hours, then 429.',
  })
  @ApiZodBody(reportSchema)
  add(
    @CurrentClient() client: ClientAuth,
    @Body(new ZodValidationPipe(reportSchema)) body: ReportInput,
  ): Promise<void> {
    return this.complaints.add(client.personId, body);
  }
}
