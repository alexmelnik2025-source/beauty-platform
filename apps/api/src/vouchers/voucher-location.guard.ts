import type { CanActivate } from '@nestjs/common';
import { notFound } from '../common/app-exception';
import type { AppRequest } from '../common/request-context';

// A replay returns before the service runs. Check the current location assignment
// from MembershipGuard before the idempotency interceptor can return voucher details.
export const voucherLocationGuard: CanActivate = {
  canActivate(context) {
    const { membership, params } = context.switchToHttp().getRequest<AppRequest>();
    if (
      !membership ||
      typeof params.locationId !== 'string' ||
      (membership.role !== 'owner' && !membership.locationIds.includes(params.locationId))
    ) {
      throw notFound('Location');
    }
    return true;
  },
};
