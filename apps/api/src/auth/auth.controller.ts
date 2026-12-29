import { setTimeout as delay } from 'node:timers/promises';
import { Body, Controller, HttpCode, HttpStatus, Inject, Post, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { AppException } from '../common/app-exception';
import { hashToken } from '../common/crypto';
import { ApiZodBody, ApiZodResponse } from '../common/openapi';
import { RateLimiterService } from '../common/rate-limiter.service';
import type { AppRequest, AuthContext } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { APP_CONFIG, type AppConfig } from '../config/config';
import {
  emailWithLocaleSchema,
  type EmailWithLocaleInput,
  loginSchema,
  refreshSchema,
  requestLoginCodeSchema,
  verifyLoginCodeSchema,
  registerSchema,
  resetPasswordSchema,
  tokenSchema,
  type LoginInput,
  type RegisterInput,
  type RequestLoginCodeInput,
  type ResetPasswordInput,
  type VerifyLoginCodeInput,
} from './auth.schemas';
import {
  loginCodeSentSchema,
  messageSchema,
  tokensSchema,
  type LoginCodeSentResponse,
  type TokenResponse,
} from './auth.responses';
import { AuthService, invalidRefresh, type IssuedTokens } from './auth.service';
import { CodeLoginService } from './code-login.service';
import { CurrentAuth, Public } from './decorators';
import { clearRefreshCookie, readRefreshCookie, setRefreshCookie } from './refresh-cookie';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const CONCURRENT_REFRESH_WAIT_MS = 50;
const ACCEPTED = { message: 'If the address can receive email, a message has been sent' };
/** AU-B7: session renewals in 15 minutes — per session, per IP, and refused tokens per IP. */
export const REFRESH_PER_SESSION = 120;
export const REFRESH_PER_IP = 1000;
export const REFRESH_FAILED_PER_IP = 120;

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  private readonly secureCookies: boolean;
  private readonly refreshLookups = new Map<
    string,
    { lookup: Promise<string>; concurrent: boolean }
  >();

  constructor(
    private readonly auth: AuthService,
    private readonly codeLogin: CodeLoginService,
    private readonly limiter: RateLimiterService,
    @Inject(APP_CONFIG) config: AppConfig,
  ) {
    this.secureCookies = config.NODE_ENV === 'production';
  }

  @Public()
  @Post('register')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Register an owner account and send a verification email' })
  @ApiZodBody(registerSchema)
  @ApiZodResponse(messageSchema, HttpStatus.ACCEPTED)
  async register(
    @Req() req: AppRequest,
    @Body(new ZodValidationPipe(registerSchema)) body: RegisterInput,
  ): Promise<typeof ACCEPTED> {
    this.limiter.hit(`register:ip:${req.ip}`, 10, HOUR);
    this.limiter.hit(`email:${body.email}`, 5, HOUR);
    await this.auth.register(body);
    return ACCEPTED;
  }

  @Public()
  @Post('verify-email')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Confirm the email address with the code from the email' })
  @ApiZodBody(tokenSchema)
  @ApiZodResponse(messageSchema)
  async verifyEmail(
    @Body(new ZodValidationPipe(tokenSchema)) body: { token: string },
  ): Promise<{ message: string }> {
    await this.auth.verifyEmail(body.token);
    return { message: 'Email confirmed' };
  }

  @Public()
  @Post('resend-verification')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Send the verification email again' })
  @ApiZodBody(emailWithLocaleSchema)
  @ApiZodResponse(messageSchema, HttpStatus.ACCEPTED)
  async resendVerification(
    @Req() req: AppRequest,
    @Body(new ZodValidationPipe(emailWithLocaleSchema)) body: EmailWithLocaleInput,
  ): Promise<typeof ACCEPTED> {
    this.limiter.hit(`resend:ip:${req.ip}`, 10, HOUR);
    this.limiter.hit(`email:${body.email}`, 5, HOUR);
    await this.auth.resendVerification(body.email, body.locale);
    return ACCEPTED;
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Sign in',
    description:
      'clientType=web: refresh token is set as an httpOnly cookie. clientType=mobile: refresh token is returned in the body; store it in the Keychain/Keystore.',
  })
  @ApiZodBody(loginSchema)
  @ApiZodResponse(tokensSchema)
  async login(
    @Req() req: AppRequest,
    @Res({ passthrough: true }) res: Response,
    @Body(new ZodValidationPipe(loginSchema)) body: LoginInput,
  ): Promise<TokenResponse> {
    this.limiter.hit(`login:ip:${req.ip}`, 30, 15 * MINUTE);
    this.limiter.hit(`login:email:${body.email}`, 10, 15 * MINUTE);
    const tokens = await this.auth.login(body, { userAgent: req.header('user-agent') });
    return this.tokenResponse(res, tokens, body.clientType);
  }

  @Public()
  @Post('code')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Send a sign-in code by email or phone (business app, no password)',
    description:
      'Send email or phone. For existing accounts and for people with a pending invitation. By phone: SMS when a gateway is connected, otherwise the code goes to the email of the account or invitation with that number. The answer is the same for every address and number.',
  })
  @ApiZodBody(requestLoginCodeSchema)
  @ApiZodResponse(loginCodeSentSchema, HttpStatus.ACCEPTED)
  requestCode(
    @Req() req: AppRequest,
    @Body(new ZodValidationPipe(requestLoginCodeSchema)) body: RequestLoginCodeInput,
  ): Promise<LoginCodeSentResponse> {
    this.limiter.hit(`login-code:ip:${req.ip}`, 20, HOUR);
    this.limiter.hit(body.phone ? `phone:${body.phone}` : `email:${body.email}`, 5, HOUR);
    return this.codeLogin.requestCode(body);
  }

  @Public()
  @Post('code/verify')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Sign in with the code (send the same email or phone)',
    description:
      'Creates the account on first sign-in of an invited person and accepts all their pending invitations. clientType=mobile: refresh token in the body.',
  })
  @ApiZodBody(verifyLoginCodeSchema)
  @ApiZodResponse(tokensSchema)
  async verifyCode(
    @Req() req: AppRequest,
    @Res({ passthrough: true }) res: Response,
    @Body(new ZodValidationPipe(verifyLoginCodeSchema)) body: VerifyLoginCodeInput,
  ): Promise<TokenResponse> {
    this.limiter.hit(`login:ip:${req.ip}`, 30, 15 * MINUTE);
    const tokens = await this.codeLogin.verifyCode(body, req.header('user-agent'));
    return this.tokenResponse(res, tokens, body.clientType);
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Get a new access token',
    description:
      'Web: uses the cookie. Mobile: send refreshToken in the body. The refresh token rotates every time.',
  })
  @ApiZodBody(refreshSchema)
  @ApiZodResponse(tokensSchema)
  async refresh(
    @Req() req: AppRequest,
    @Res({ passthrough: true }) res: Response,
    @Body(new ZodValidationPipe(refreshSchema)) body: { refreshToken?: string },
  ): Promise<TokenResponse> {
    // AU-B7 (owner 08.12.2026): several salon devices share one Wi-Fi (one IP), and every page
    // load of the web panel renews the session — so the limit is kept per session (120 renewals
    // in 15 minutes) with a much higher cap per IP (1000). Guessing tokens stays limited: an IP
    // with 120 refused tokens in 15 minutes is refused before any token is checked.
    this.limiter.hit(`refresh:ip:${req.ip}`, REFRESH_PER_IP, 15 * MINUTE);
    this.limiter.check(`refresh:failed:ip:${req.ip}`, REFRESH_FAILED_PER_IP);
    const fromBody = body.refreshToken;
    const token = fromBody ?? readRefreshCookie(req);
    if (!token) throw invalidRefresh();

    // Share only the first lookup. Each request counts towards the session limit,
    // but only the first may rotate the token or write the cookie.
    const key = hashToken(token);
    const pending = this.refreshLookups.get(key);
    const batch = pending ?? { lookup: this.auth.sessionOfRefreshToken(token), concurrent: false };
    if (pending) pending.concurrent = true;
    else this.refreshLookups.set(key, batch);
    let sessionId: string | undefined;
    try {
      sessionId = await batch.lookup;
      this.limiter.hit(`refresh:session:${sessionId}`, REFRESH_PER_SESSION, 15 * MINUTE);
      if (pending) throw invalidRefresh();
      const tokens = await this.auth.refresh(token, sessionId);
      // Only for a burst: let queued connections arrive before sending the winner.
      // No grace period after the response, even for an immediate replay.
      if (batch.concurrent) await delay(CONCURRENT_REFRESH_WAIT_MS);
      return this.tokenResponse(res, tokens, fromBody ? 'mobile' : 'web');
    } catch (error) {
      if (error instanceof AppException && error.getStatus() === HttpStatus.UNAUTHORIZED) {
        this.limiter.note(`refresh:failed:ip:${req.ip}`, 15 * MINUTE);
        // A competing tab may already have set a fresh cookie for this session.
        if (!fromBody && !sessionId) clearRefreshCookie(res, this.secureCookies);
      }
      throw error;
    } finally {
      if (!pending) this.refreshLookups.delete(key);
    }
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Sign out of this device' })
  async logout(
    @CurrentAuth() auth: AuthContext,
    @Req() req: AppRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const clearCookie = await this.auth.logout(auth, readRefreshCookie(req));
    if (clearCookie) clearRefreshCookie(res, this.secureCookies);
  }

  @Public()
  @Post('forgot-password')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Send a password reset email' })
  @ApiZodBody(emailWithLocaleSchema)
  @ApiZodResponse(messageSchema, HttpStatus.ACCEPTED)
  async forgotPassword(
    @Req() req: AppRequest,
    @Body(new ZodValidationPipe(emailWithLocaleSchema)) body: EmailWithLocaleInput,
  ): Promise<typeof ACCEPTED> {
    this.limiter.hit(`forgot:ip:${req.ip}`, 10, HOUR);
    this.limiter.hit(`email:${body.email}`, 5, HOUR);
    await this.auth.forgotPassword(body.email, body.locale);
    return ACCEPTED;
  }

  @Public()
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Set a new password with the code from the email; signs out all devices',
  })
  @ApiZodBody(resetPasswordSchema)
  @ApiZodResponse(messageSchema)
  async resetPassword(
    @Req() req: AppRequest,
    @Body(new ZodValidationPipe(resetPasswordSchema)) body: ResetPasswordInput,
  ): Promise<{ message: string }> {
    this.limiter.hit(`reset:ip:${req.ip}`, 20, HOUR);
    await this.auth.resetPassword(body);
    return { message: 'Password changed. Sign in with the new password' };
  }

  private tokenResponse(
    res: Response,
    tokens: IssuedTokens,
    clientType: 'web' | 'mobile',
  ): TokenResponse {
    if (clientType === 'web') {
      setRefreshCookie(res, tokens.refreshToken, tokens.refreshExpiresAt, this.secureCookies);
    }
    return {
      accessToken: tokens.accessToken,
      expiresIn: tokens.expiresIn,
      user: tokens.user,
      ...(clientType === 'mobile'
        ? {
            refreshToken: tokens.refreshToken,
            refreshExpiresAt: tokens.refreshExpiresAt.toISOString(),
          }
        : {}),
    };
  }
}
