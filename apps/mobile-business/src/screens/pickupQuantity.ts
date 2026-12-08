import type { ProductList } from '../api';

export function pickupQuantity(reserved: ProductList['reserved'] | undefined): number {
  return reserved?.reduce((total, item) => total + item.quantity, 0) ?? 0;
}
