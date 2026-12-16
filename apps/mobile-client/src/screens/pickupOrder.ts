import type { components, paths } from '@beauty/api-client';
import { ApiError, type ShippingOrder, type ShopProduct } from '../api';
import { API_URL } from '../config';
import { tokenStore } from '../storage';

export type Schedule = components['schemas']['PickupSchedule'];
type PickupBody =
  paths['/v1/client/locations/{slug}/shop/pickups']['post']['requestBody']['content']['application/json'];

export function pickupGroups(items: ShopProduct[]) {
  const groups = new Map<string, ShopProduct[]>();
  for (const item of items) {
    const offer = item.offers[0];
    if (!offer) continue;
    const group = groups.get(offer.salon.slug) ?? [];
    group.push(item);
    groups.set(offer.salon.slug, group);
  }
  return groups;
}

async function request<T>(slug: string, scope: 'public' | 'client', init: RequestInit) {
  const response = await fetch(
    API_URL + '/v1/' + scope + '/locations/' + encodeURIComponent(slug) + '/shop/pickups',
    init,
  );
  if (!response.ok) {
    const result = await response.json().catch(() => null);
    throw new ApiError(response.status, response.statusText, result?.error?.code);
  }
  return (await response.json()) as T;
}

export function pickupSchedule(slug: string, signal: AbortSignal) {
  return request<Schedule>(slug, 'public', { signal });
}

export async function orderPickup(
  slug: string,
  body: PickupBody,
  key: string,
  guest?: { email: string; code: string },
) {
  const token = guest ? null : await tokenStore.get();
  if (!guest && !token) throw new ApiError(401, 'Sign in again');
  return request<ShippingOrder>(slug, guest ? 'public' : 'client', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'idempotency-key': key,
      ...(token ? { authorization: 'Bearer ' + token } : {}),
    },
    body: JSON.stringify({ ...body, ...guest }),
  });
}
