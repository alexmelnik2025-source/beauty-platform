import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import { z } from 'zod';
import { CurrentAuth } from '../auth/decorators';
import { notFound } from '../common/app-exception';
import type { AuthContext } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { PanelAccessService, type Proof } from './panel-access.service';
import { PlatformAdminGuard, WithoutSecondStep } from './platform-admin.guard';

const text = z.string().max(20_000);
/** What the browser gives; the library checks the contents. */
const credential = z.looseObject({
  id: z.string().max(2_000),
  rawId: z.string().max(2_000),
  type: z.literal('public-key'),
  response: z.looseObject({ clientDataJSON: text }),
  clientExtensionResults: z.looseObject({}),
});
const appCode = z.strictObject({ code: z.string().regex(/^\d{6}$/) });
const passkeySchema = z.strictObject({
  name: z.string().trim().min(1).max(60),
  response: credential.transform((value) => value as unknown as RegistrationResponseJSON),
});
const proofSchema = z.union([
  appCode,
  z.strictObject({ backupCode: z.string().min(16).max(40) }),
  z.strictObject({
    passkey: credential.transform((value) => value as unknown as AuthenticationResponseJSON),
  }),
]);

// Internal platform panel only, outside the shared client SDK.
/** N94: the only panel page that opens before the second step. */
@ApiExcludeController()
@Controller('admin/access')
@UseGuards(PlatformAdminGuard)
@WithoutSecondStep(true)
export class PanelAccessController {
  constructor(private readonly access: PanelAccessService) {}

  @Get()
  state(@CurrentAuth() auth: AuthContext) {
    return this.access.state(auth);
  }

  @Post('app')
  startApp(@CurrentAuth() auth: AuthContext) {
    return this.access.startApp(auth);
  }

  @Post('app/confirm')
  confirmApp(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(appCode)) { code }: { code: string },
  ) {
    return this.access.confirmApp(auth, code);
  }

  @Delete('app')
  @HttpCode(HttpStatus.NO_CONTENT)
  removeApp(@CurrentAuth() auth: AuthContext) {
    return this.access.removeApp(auth);
  }

  @Post('passkeys/options')
  startPasskey(@CurrentAuth() auth: AuthContext) {
    return this.access.startPasskey(auth);
  }

  @Post('passkeys')
  addPasskey(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(passkeySchema)) body: z.infer<typeof passkeySchema>,
  ) {
    return this.access.addPasskey(auth, body.name, body.response);
  }

  @Delete('passkeys/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  removePasskey(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe({ exceptionFactory: () => notFound('Passkey') })) id: string,
  ) {
    return this.access.removePasskey(auth, id);
  }

  @Post('backup-codes')
  newBackupCodes(@CurrentAuth() auth: AuthContext) {
    return this.access.newBackupCodes(auth);
  }

  @Post('check/options')
  @HttpCode(HttpStatus.OK)
  startCheck(@CurrentAuth() auth: AuthContext) {
    return this.access.startCheck(auth);
  }

  @Post('check')
  @HttpCode(HttpStatus.OK)
  check(@CurrentAuth() auth: AuthContext, @Body(new ZodValidationPipe(proofSchema)) proof: Proof) {
    return this.access.check(auth, proof);
  }

  @Post('close')
  @HttpCode(HttpStatus.NO_CONTENT)
  close(@CurrentAuth() auth: AuthContext) {
    return this.access.close(auth);
  }
}
