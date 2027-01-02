import { expect, it } from 'vitest';
import type { LoyaltyProgram, Prisma } from '../src/generated/prisma/client';
import { bonusAllocation, cashbackDefaults } from '../src/loyalty/salon-bonuses';

it.each([
  [11000, 0],
  [10999, 1],
  [8000, 3000],
])(
  'limits product bonuses after a concurrent voucher payment of %i grosze',
  async (amountGrosze, left) => {
    const db = {
      productSale: {
        findMany: async () => [{ productId: 'wax', quantity: 1, unitPriceGrosze: 3000 }],
      },
      giftVoucherUse: { aggregate: async () => ({ _sum: { amountGrosze } }) },
    } as unknown as Prisma.TransactionClient;
    const visit = {
      id: 'visit',
      customerId: 'client',
      serviceId: 'cut',
      priceGrosze: 8500,
      discountGrosze: 500,
      location: { organizationId: 'salon', currency: 'PLN' },
    };
    const program = { ...cashbackDefaults, enabled: true } as LoyaltyProgram;
    expect(await bonusAllocation(db, visit, program, 5000)).toEqual({ service: 0, products: left });
  },
);
