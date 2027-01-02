import { applyDecorators, type ExecutionContext, UseGuards } from '@nestjs/common';
import { ApiHeader } from '@nestjs/swagger';
import { notFound } from '../../common/app-exception';
import { Idempotent } from '../../common/idempotency.interceptor';
import type { AppRequest } from '../../common/request-context';

// MembershipGuard checks the organization and role. Check the branch before the
// interceptor too: a replay returns the saved result without invoking the service.
export const ImportBatch = () =>
  applyDecorators(
    UseGuards({
      canActivate(context: ExecutionContext) {
        const { membership, params } = context.switchToHttp().getRequest<AppRequest>();
        if (membership?.role === 'owner') return true;
        if (
          membership?.role === 'manager' &&
          membership.locationIds.includes(String(params.locationId))
        )
          return true;
        throw notFound('Location');
      },
    }),
    Idempotent(),
    ApiHeader({
      name: 'Idempotency-Key',
      required: false,
      description: 'Reuse the same key to retry one import batch within 24 hours.',
    }),
  );
