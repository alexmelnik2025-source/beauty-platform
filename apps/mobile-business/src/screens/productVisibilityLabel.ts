import type { Product } from '../api';
import type { Dictionary } from '../i18n';

export function productVisibilityLabel(
  product: Pick<Product, 'active' | 'inSalonShop' | 'inMarketplace'>,
  labels: Dictionary['products'],
) {
  if (!product.active || !product.inSalonShop) return labels.hidden;
  return product.inMarketplace ? labels.inShop : labels.onSalonPage;
}
