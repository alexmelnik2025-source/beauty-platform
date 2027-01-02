import type { components } from '@beauty/api-client';
import { ApiError } from '../api';
import { API_URL } from '../config';
import { clientHeaders, request } from './pickupOrder';

/**
 * N50: cancelling and returning a delivered order. Only the signed-in buyer: a link that follows
 * the parcel never opens returns. No React Native here.
 */
export type OrderReturns = components['schemas']['OrderReturns'];
export type OrderReturn = components['schemas']['OrderReturn'];
export type ReturnKind = OrderReturn['kind'];
export const MAX_RETURN_PHOTOS = 4;

const path = (orderId: string, rest = '') =>
  'client/shop/orders/' + encodeURIComponent(orderId) + '/returns' + rest;

async function headers(extra: Record<string, string> = {}) {
  return { ...(await clientHeaders()), accept: 'application/json', ...extra };
}

function checked(orderId: string, result: OrderReturns) {
  if (
    result?.orderId !== orderId ||
    !Array.isArray(result.items) ||
    !Array.isArray(result.returns) ||
    result.items.some((item) => !Number.isSafeInteger(item?.remaining) || item.remaining < 0)
  )
    throw new ApiError(502, 'Invalid returns');
  return result;
}

export async function readReturns(orderId: string, signal: AbortSignal) {
  return checked(
    orderId,
    await request<OrderReturns>(path(orderId), { signal, headers: await headers() }),
  );
}

/** Safe to repeat: an order that is already cancelled answers the same. */
export async function cancelOrder(orderId: string, signal: AbortSignal) {
  const result = checked(
    orderId,
    await request<OrderReturns>('client/shop/orders/' + encodeURIComponent(orderId) + '/cancel', {
      method: 'POST',
      signal,
      headers: await headers(),
    }),
  );
  if (result.status !== 'cancelled') throw new TypeError('Unconfirmed cancellation');
  return result;
}

export async function sendReturn(
  orderId: string,
  body: {
    kind: ReturnKind;
    requestId: string;
    items: { orderItemId: string; quantity: number }[];
    description?: string;
  },
  signal: AbortSignal,
) {
  const claim = await request<OrderReturn>(path(orderId), {
    method: 'POST',
    signal,
    headers: await headers({ 'content-type': 'application/json' }),
    body: JSON.stringify(body),
  });
  if (typeof claim?.id !== 'string' || claim.orderId !== orderId)
    throw new TypeError('Unconfirmed return');
  return claim;
}

/** The same slot again replaces the same photo, so a lost answer is safe to repeat. */
export async function sendReturnPhoto(
  claim: Pick<OrderReturn, 'id' | 'orderId'>,
  slot: number,
  photo: Blob,
  type: string,
  signal: AbortSignal,
) {
  const response = await fetch(
    API_URL + '/v1/' + path(claim.orderId, '/' + encodeURIComponent(claim.id) + '/photos/' + slot),
    { method: 'PUT', signal, headers: await headers({ 'content-type': type }), body: photo },
  );
  if (response.ok) return;
  const failure = (await response.json().catch(() => null)) as {
    error?: { code?: string };
  } | null;
  throw new ApiError(response.status, response.statusText, failure?.error?.code);
}

/** The server takes only a UUID here, and the phone's engine may have no randomUUID. */
export function returnRequestId(): string {
  const uuid = (globalThis.crypto as { randomUUID?: () => string } | undefined)?.randomUUID?.();
  return (
    uuid ??
    'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () =>
      Math.floor(Math.random() * 16).toString(16),
    )
  );
}

/** How many of the steps of "Jak to pójdzie" are behind. */
export function stepsDone({ kind, status }: Pick<OrderReturn, 'kind' | 'status'>): number {
  const own = { submitted: 1, accepted: 2, received: 3, refunded: 4, rejected: 1 }[status];
  // Withdrawing needs no reason, so the seller's answer is no step of its own.
  return kind === 'withdrawal' && own > 1 ? own - 1 : own;
}

/** What is left to send: every free piece, or only what the buyer kept in the choice. */
export function returnLines(items: OrderReturns['items'], chosen: Record<string, number>) {
  return items
    .map(({ orderItemId, remaining }) => ({
      orderItemId,
      quantity: Math.min(remaining, chosen[orderItemId] ?? remaining),
    }))
    .filter((line) => line.quantity > 0);
}
