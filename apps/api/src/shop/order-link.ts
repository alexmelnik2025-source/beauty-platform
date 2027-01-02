import { createHmac } from 'node:crypto';
import type { AppConfig } from '../config/config';

export function orderStatusToken(config: AppConfig, id: string) {
  return createHmac('sha256', config.JWT_ACCESS_SECRET)
    .update('shipping-status:' + id)
    .digest('hex');
}

export function orderStatusUrl(config: AppConfig, id: string) {
  return new URL('/v1/public/shop/orders/' + orderStatusToken(config, id), config.APP_WEB_URL).href;
}

/** What an order without a client's name is called. */
export const orderNumber = (id: string) => '#' + id.slice(0, 8).toUpperCase();
