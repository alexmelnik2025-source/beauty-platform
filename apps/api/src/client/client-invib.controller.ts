import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import { notFound } from '../common/app-exception';
import { ApiZodBody, ApiZodResponse } from '../common/openapi';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import {
  answerConsentSchema,
  clientWorksSchema,
  type ClientWorksResponse,
} from '../invib/invib.schemas';
import { InvibService } from '../invib/invib.service';
import { ClientGuard, CurrentClient } from './client-auth';
import type { ClientAuth } from './client.service';

/** "Moje zgody": photos from my visits that a specialist wants to show in InVib. */
@ApiTags('client app')
@Public()
@UseGuards(ClientGuard)
@ApiBearerAuth()
@Controller('client/invib')
export class ClientInvibController {
  constructor(private readonly invib: InvibService) {}

  @Get()
  @ApiOperation({ summary: 'Photos I was asked about, and my answers' })
  @ApiZodResponse(clientWorksSchema)
  list(@CurrentClient() client: ClientAuth): Promise<ClientWorksResponse> {
    return this.invib.forClient(client.personId);
  }

  @Put(':workId/consent')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Agree, refuse, or take the consent back',
    description: 'Taking it back hides the photo at once. The visit is not affected.',
  })
  @ApiZodBody(answerConsentSchema)
  answer(
    @CurrentClient() client: ClientAuth,
    @Param('workId', new ParseUUIDPipe({ exceptionFactory: () => notFound('Work') })) id: string,
    @Body(new ZodValidationPipe(answerConsentSchema)) { agree }: { agree: boolean },
  ): Promise<void> {
    return this.invib.answer(client.personId, id, agree);
  }
}
