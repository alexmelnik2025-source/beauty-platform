import { offersBlik } from './american';
import type { AppointmentDetail } from './api';

/** Task 227: how the client paid, in the order the picker shows them. */
export type PaymentMethod = NonNullable<AppointmentDetail['paymentMethod']>;
export const PAYMENT_METHODS = [
  'cash',
  'card',
  'blik',
  'transfer',
  'other',
] as const satisfies readonly PaymentMethod[];
// A new value on the server must be added above, or this line fails to compile.
const _everyMethod: Exclude<PaymentMethod, (typeof PAYMENT_METHODS)[number]> extends never
  ? true
  : never = true;
void _everyMethod;

/** The ways to pay the open salon offers; one already in use stays, also BLIK outside Poland. */
export function offeredMethods<T extends string>(
  methods: readonly T[],
  ...used: (string | null | undefined)[]
): T[] {
  return methods.filter((method) => method !== 'blik' || offersBlik() || used.includes(method));
}

/** A tap on the chosen method takes it off again ("not said"). */
export function toggleMethod(
  current: PaymentMethod | null,
  tapped: PaymentMethod,
): PaymentMethod | null {
  return current === tapped ? null : tapped;
}

/** The request body of "Opłacono" / "Cofnij opłatę"; a method only goes with a payment. */
export function paymentBody(
  version: number,
  paid: boolean,
  method?: PaymentMethod | null,
  bonusGrosze?: number,
  paymentNote?: string | null,
  dueGrosze?: number,
  refundReason?: string,
): {
  version: number;
  paid: boolean;
  method?: PaymentMethod | null;
  bonusGrosze?: number;
  paymentNote?: string | null;
  dueGrosze?: number;
  reason?: string;
} {
  return {
    version,
    paid,
    ...(!paid && refundReason?.trim() && { reason: refundReason.trim() }),
    // Omit unrecognized server values. Only an explicit null clears the saved method.
    ...(paid &&
      method !== undefined &&
      (method === null || PAYMENT_METHODS.includes(method)) && { method }),
    ...(paid && bonusGrosze !== undefined && bonusGrosze !== 0 && { bonusGrosze }),
    ...(paid && paymentNote !== undefined && { paymentNote }),
    ...(paid && dueGrosze !== undefined && { dueGrosze }),
  };
}
