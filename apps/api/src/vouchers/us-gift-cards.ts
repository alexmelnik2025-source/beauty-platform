import type { Location } from '../generated/prisma/client';

/** Gift cards of salons in the USA (owner 01.01.2027). Nothing here applies anywhere else. */

/** Federal law allows no end before 5 years, several states none at all: one rule for all of them. */
export const neverExpires = (salon: Pick<Location, 'country'>): boolean => salon.country === 'US';

/** States that ask for more than the rest of the country, in cents. */
const CASH_OUT_BELOW: Record<string, number> = { CA: 1_500 };
/** New York by law; the other states by our own choice. */
const CASH_OUT_BELOW_ELSEWHERE = 500;

/** A rest smaller than this may be given to the client in cash; 0 = never. */
export function cashOutBelowGrosze(
  salon: Pick<Location, 'country' | 'state' | 'currency'>,
): number {
  if (salon.country !== 'US' || salon.currency !== 'USD') return 0;
  return CASH_OUT_BELOW[salon.state ?? ''] ?? CASH_OUT_BELOW_ELSEWHERE;
}
