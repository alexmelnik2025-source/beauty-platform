import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Public } from '../auth/decorators';
import { ApiZodBody, ApiZodResponse } from '../common/openapi';
import { RateLimiterService } from '../common/rate-limiter.service';
import type { AppRequest } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { APP_CONFIG, type AppConfig } from '../config/config';
import {
  accountDeletedSchema,
  accountDeletionPreviewSchema,
  deleteAccountSchema,
  type AccountDeletedResponse,
  type AccountDeletionPreview,
  type DeleteAccountInput,
} from './account-deletion.responses';
import { AccountDeletionService } from './account-deletion.service';
import { clearClientCookie, ClientGuard, CurrentClient, readClientToken } from './client-auth';
import type { ClientAuth } from './client.service';

const MINUTE = 60_000;

/** "Delete account": the client's own, in the app and in the website's cabinet. */
@ApiTags('client app')
@Public()
@Controller('client/account')
export class AccountDeletionController {
  private readonly secureCookies: boolean;

  constructor(
    private readonly deletion: AccountDeletionService,
    private readonly limiter: RateLimiterService,
    @Inject(APP_CONFIG) config: AppConfig,
  ) {
    this.secureCookies = config.NODE_ENV === 'production';
  }

  @Get('deletion')
  @UseGuards(ClientGuard)
  @Header('Cache-Control', 'no-store')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'What deleting the account loses, cancels and keeps' })
  @ApiZodResponse(accountDeletionPreviewSchema)
  preview(@CurrentClient() client: ClientAuth): Promise<AccountDeletionPreview> {
    return this.deletion.preview(client);
  }

  /** No guard: a repeat after a lost answer has no session any more, and gets the same answer. */
  @Post('delete')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Delete the account of the signed-in client, in every salon',
    description:
      'All or nothing. 403 CONFIRMATION_REQUIRED: the sign-in is not recent, send `code`. 409 ACCOUNT_DELETION_BLOCKED: something must be finished first (see the preview). 409 ACCOUNT_CHANGED: show the preview again. Repeating it after success returns the same answer for a day.',
  })
  @ApiZodBody(deleteAccountSchema)
  @ApiZodResponse(accountDeletedSchema)
  async remove(
    @Req() req: AppRequest,
    @Body(new ZodValidationPipe(deleteAccountSchema)) body: DeleteAccountInput,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AccountDeletedResponse> {
    this.limiter.hit(`client-delete:ip:${req.ip}`, 30, 15 * MINUTE);
    const deleted = await this.deletion.remove(readClientToken(req), body);
    clearClientCookie(res, this.secureCookies);
    return deleted;
  }
}
