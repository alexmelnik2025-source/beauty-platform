import { AppException } from '../common/app-exception';
import type { ShippingInput } from './shipping.schemas';

/** Compare the exact lines about to be saved, in request order, including free delivery. */
export function checkShippingPrices(
  input: ShippingInput,
  items: { name: string; unitPriceGrosze: number }[],
  shippingGrosze: number,
) {
  const changes = [];
  for (const [index, item] of items.entries()) {
    const { expectedPriceGrosze, productId } = input.items[index]!;
    if (expectedPriceGrosze !== undefined && expectedPriceGrosze !== item.unitPriceGrosze)
      changes.push({
        path: `items.${index}.expectedPriceGrosze`,
        message: 'Product price changed',
        productId,
        name: item.name,
        oldPriceGrosze: expectedPriceGrosze,
        newPriceGrosze: item.unitPriceGrosze,
      });
  }
  const { expectedShippingGrosze } = input;
  if (expectedShippingGrosze !== undefined && expectedShippingGrosze !== shippingGrosze)
    changes.push({
      path: 'expectedShippingGrosze',
      message: 'Shipping fee changed',
      oldPriceGrosze: expectedShippingGrosze,
      newPriceGrosze: shippingGrosze,
    });
  if (changes.length) throw new AppException(409, 'PRICE_CHANGED', 'Order prices changed', changes);
}
