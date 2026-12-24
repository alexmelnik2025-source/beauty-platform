import { z } from 'zod';
import type { MembershipContext } from '../common/request-context';
import type { Prisma } from '../generated/prisma/client';

export const saleStaffChoice = z.strictObject({
  saleStaffId: z
    .uuid()
    .nullable()
    .describe('Owner only. An active specialist of this salon, or null for no commission.'),
});
export const handOverSchema = saleStaffChoice.partial();
export const saleStaffFields = {
  saleStaffId: z.uuid().nullable().optional(),
  saleStaffName: z.string().nullable().optional(),
  earnsProductCommission: z
    .boolean()
    .optional()
    .describe('Only visible to the owner, manager or credited specialist'),
};

export const saleStaffSelect = {
  id: true,
  displayName: true,
  userId: true,
  productCommissionPermille: true,
};
type Specialist = Prisma.StaffMemberGetPayload<{ select: typeof saleStaffSelect }>;

export function creditedStaff<T>(
  sale: { withoutStaff: boolean; saleStaff: T | null },
  visitStaff: T | null,
) {
  return sale.withoutStaff ? null : (sale.saleStaff ?? visitStaff);
}

export function saleStaffView(staff: Specialist | null, m: MembershipContext, userId: string) {
  return {
    saleStaffId: staff?.id ?? null,
    saleStaffName: staff?.displayName ?? null,
    ...(staff && (m.role === 'owner' || m.role === 'manager' || staff.userId === userId)
      ? { earnsProductCommission: staff.productCommissionPermille > 0 }
      : {}),
  };
}

/** The query equivalent of creditedStaff, including the fallback for historical sales. */
export function ownSales(staffIds: string[]): Prisma.ProductSaleWhereInput {
  return {
    withoutStaff: false,
    OR: [
      { saleStaffId: { in: staffIds } },
      { saleStaffId: null, appointment: { staffId: { in: staffIds } } },
    ],
  };
}
