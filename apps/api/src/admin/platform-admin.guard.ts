import { CanActivate, ExecutionContext, HttpStatus, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppException, forbidden, notFound } from '../common/app-exception';
import type { AppRequest } from '../common/request-context';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { PrismaService } from '../prisma/prisma.service';

/** True when the user is a platform administrator (verified email listed in PLATFORM_ADMIN_EMAILS). */
export function isPlatformAdmin(
  config: AppConfig,
  user: { email: string; emailVerifiedAt: Date | null },
): boolean {
  return user.emailVerifiedAt !== null && config.PLATFORM_ADMIN_EMAILS.includes(user.email);
}

/** Keep existing administration routes hidden unless a controller explicitly returns 403. */
export const ReportAdminDenial = Reflector.createDecorator<boolean>();

/** N94: a second step this old still lets a dangerous action through. */
export const CONFIRMED_FOR_MS = 5 * 60_000;
/** A dangerous action: needs a second step made just now, not only an open panel. */
export const ConfirmAgain = Reflector.createDecorator<boolean>();
/** Only for the page where the second step is set up and made. */
export const WithoutSecondStep = Reflector.createDecorator<boolean>();

/** Platform administrators only, and only with the second step made on this signed-in device. */
@Injectable()
export class PlatformAdminGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AppRequest>();
    if (!request.auth) throw notFound('Page');
    const { userId, sessionId } = request.auth;
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !isPlatformAdmin(this.config, user)) {
      if (this.reflector.get(ReportAdminDenial, context.getClass())) throw forbidden();
      throw notFound('Page');
    }
    // An access token outlives the sign-out by some minutes; the panel does not.
    const session = await this.prisma.session.findFirst({
      where: { id: sessionId, userId, revokedAt: null },
      select: { panel: true },
    });
    if (!session) throw new AppException(HttpStatus.UNAUTHORIZED, 'UNAUTHORIZED', 'Signed out');
    if (this.reflector.get(WithoutSecondStep, context.getClass())) return true;
    const open = session.panel;
    if (!open || open.expiresAt.getTime() <= Date.now()) {
      throw new AppException(HttpStatus.FORBIDDEN, 'PANEL_LOCKED', 'The second step is needed');
    }
    if (
      this.reflector.get(ConfirmAgain, context.getHandler()) &&
      open.confirmedAt.getTime() <= Date.now() - CONFIRMED_FOR_MS
    ) {
      throw new AppException(HttpStatus.FORBIDDEN, 'PANEL_CONFIRM', 'Make the second step again');
    }
    return true;
  }
}
