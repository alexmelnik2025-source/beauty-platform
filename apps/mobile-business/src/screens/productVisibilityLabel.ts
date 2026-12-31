import type { Product } from '../api';
import type { Dictionary } from '../i18n';

export function productVisibilityLabel(
  product: Pick<Product, 'active' | 'inSalonShop' | 'inMarketplace'> | null | undefined,
  labels: Dictionary['products'],
) {
  if (product?.active !== true || product.inSalonShop !== true) return labels.hidden;
  return product.inMarketplace === true ? labels.inShop : labels.onSalonPage;
}
