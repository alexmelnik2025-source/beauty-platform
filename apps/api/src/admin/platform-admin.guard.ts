import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { forbidden, notFound } from '../common/app-exception';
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
    const user = await this.prisma.user.findUnique({ where: { id: request.auth.userId } });
    if (!user || !isPlatformAdmin(this.config, user)) {
      if (this.reflector.get(ReportAdminDenial, context.getClass())) throw forbidden();
      throw notFound('Page');
    }
    return true;
  }
}
