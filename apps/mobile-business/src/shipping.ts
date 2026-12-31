import { ApiError, type ShippingOrder } from './api';

export function shippingAmount(input: string): number | null {
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(input.trim());
  if (!match) return null;
  const amount = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return amount <= 10000000 ? amount : null;
}

export function shippingDone(order: Pick<ShippingOrder, 'status'> | null | undefined) {
  return order?.status === 'cancelled' || order?.status === 'delivered';
}

export function shippingErrorPath(error: unknown) {
  return error instanceof ApiError && error.status === 400 ? error.details[0]?.path : undefined;
}

export function shippingAmountErrors(price: string, threshold: string, message: string) {
  return {
    shippingPriceGrosze: shippingAmount(price) === null ? message : undefined,
    freeShippingFromGrosze:
      threshold.trim() && shippingAmount(threshold) === null ? message : undefined,
  };
}
