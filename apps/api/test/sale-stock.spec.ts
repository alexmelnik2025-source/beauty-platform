import { expect, it, vi } from 'vitest';
import { freeStock, lowStock, takeStock } from '../src/booking/sale-stock';
import type { Prisma } from '../src/generated/prisma/client';

it.each([
  [5, 0, 2, 5, false],
  [5, 3, 2, 2, true],
  [5, 5, 0, 0, true],
  [5, 7, 0, 0, true],
  [5, 5, null, 0, false],
  [null, 3, 2, null, false],
] as const)(
  'counts free pieces for %s in stock, %i held and warning at %s',
  (quantity, held, threshold, free, low) => {
    expect(freeStock(quantity, held)).toBe(free);
    expect(lowStock(quantity, held, threshold)).toBe(low);
  },
);

it('stops the sale before writing stock or movements if any stocked lot has expired', async () => {
  const write = vi.fn();
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ expired: false }, { expired: true }]),
    product: { updateMany: write },
    stockMovement: { create: write },
  } as unknown as Prisma.TransactionClient;
  await expect(takeStock(tx, { id: 'oil', stockQuantity: 5 }, 1, 'user')).rejects.toMatchObject({
    code: 'LOT_EXPIRED',
  });
  expect(write).not.toHaveBeenCalled();
});
