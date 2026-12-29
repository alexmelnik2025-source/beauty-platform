import type { ProductList } from '../api';

export function pickupQuantity(reserved: ProductList['reserved'] | undefined): number {
  if (!Array.isArray(reserved)) return 0;
  let total = 0;
  for (const item of reserved) {
    if (Number.isSafeInteger(item?.quantity) && item.quantity > 0) total += item.quantity;
  }
  return total;
}
