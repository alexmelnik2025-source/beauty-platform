import { Body, Controller, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import { ApiZodBody } from '../common/openapi';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import {
  ClientPushService,
  registerPushDeviceSchema,
  unregisterPushDeviceSchema,
  type RegisterPushDeviceInput,
  type UnregisterPushDeviceInput,
} from '../client-push/client-push.service';
import { ClientGuard, CurrentClient } from './client-auth';
import type { ClientAuth } from './client.service';

/** Push messages about my visits on this phone (client app, Expo). */
@ApiTags('client app')
@Public()
@UseGuards(ClientGuard)
@ApiBearerAuth()
@Controller('client/push-devices')
export class ClientPushController {
  constructor(private readonly push: ClientPushService) {}

  @Post()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Turn on push on this phone: the Expo push token of the client app',
    description:
      'Idempotent (one row per token; the same phone signed in by someone else moves to them). Signing out removes it. ' +
      'Pushes: data = { type, appointmentId }, type ∈ client_confirmation | client_awaiting_approval | client_reminder_days | ' +
      'client_reminder | client_rescheduled | client_changed | client_cancelled | visit_summary. ' +
      '400 VALIDATION_ERROR when the token is not "ExponentPushToken[…]".',
  })
  @ApiZodBody(registerPushDeviceSchema)
  async register(
    @CurrentClient() client: ClientAuth,
    @Body(new ZodValidationPipe(registerPushDeviceSchema)) body: RegisterPushDeviceInput,
  ): Promise<void> {
    await this.push.register(client, body);
  }

  @Post('remove')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Turn off push on this phone (no error if it was not on)' })
  @ApiZodBody(unregisterPushDeviceSchema)
  async unregister(
    @CurrentClient() client: ClientAuth,
    @Body(new ZodValidationPipe(unregisterPushDeviceSchema)) body: UnregisterPushDeviceInput,
  ): Promise<void> {
    await this.push.unregister(client.personId, body);
  }
}
